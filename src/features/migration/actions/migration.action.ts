"use server"
import {userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {ServerActionResult} from "@/types/action-type";
import {z} from "zod";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {and, eq, inArray, isNull} from "drizzle-orm";
import {dispatchStorage} from "@/features/storages/utils/storages.dispatch";
import {v4 as uuidv4} from "uuid";
import {getTodayISODate} from "@/utils/date-formatting";
import {withUpdatedAt} from "@/db/utils";
import {getBackupExtension, getBackupFolderName} from "@/utils/file-prefix";
import {assertCanOperateDatabase} from "@/features/database/utils/database-acl";
import {isReplica} from "@/features/database/utils/backup-method";
import {loadChain} from "@/features/database/services/physical-chain.service";
import {FOREIGN_FILE, ownsBackupFile} from "@/features/database/services/stored-file.service";
import {migrationChainIds} from "@/features/database/utils/physical-chain";
import type {BackupStorage} from "@/db/schema/14_storage-backup";
import {Readable, pipeline} from "node:stream";
import {logger} from "@/lib/logger";
import {reencryptStream} from "@/lib/backup-crypto/stream";
import {resolveKeyRef} from "@/features/agents/utils/keys.server";
import {formatEncryptionKey, type KeyRef, parseEncryptionKey} from "@/utils/status-crypto";
import {backupKeyFor} from "@/features/agents/utils/restore-key";
import {after} from "next/server";
import {runSnapshotMigration, type SnapshotCopy} from "@/features/migration/services/snapshot-migration.service";

const log = logger.child({module: "migration"});

const isLive = (storage: BackupStorage) => storage.deletedAt === null;
const isUsable = (storage: BackupStorage) => isLive(storage) && storage.status === "success" && storage.presence !== "missing";
const isPhysicalBackup = (backup: {storages: BackupStorage[]}) =>
    backup.storages.some((storage) => isLive(storage) && storage.engine === "physical");
const rejected = (message: string) => ({success: false as const, actionError: {message, status: 400}});
const isEncryptedFile = (storage: BackupStorage) => storage.path?.endsWith(".enc") ?? false;

function snapshotSuccessMessage(copied: number, queued: number): string | null {
    if (queued === 0) return null;
    const background = `${queued} snapshot(s) are being copied in the background and show as ongoing on the target until done.`;
    return copied === 0 ? background : `${copied} backup(s) copied; ${background}`;
}

async function reencryptCopy(storage: BackupStorage, pathTo: string, target: KeyRef): Promise<boolean> {
    const metadata = {storageId: storage.storageChannelId, fileKind: "backups" as const};
    const fromKey = await resolveKeyRef(parseEncryptionKey(storage.encryptionKey));
    const toKey = await resolveKeyRef(target);
    const source = await dispatchStorage({action: "get", data: {path: storage.path ?? ""}, metadata}, undefined, storage.storageChannelId);
    if (!source.success || !(source.file instanceof Readable)) {
        log.error({path: storage.path, error: source.error}, "Migration source unreadable");
        return false;
    }
    const rekeyed = pipeline(source.file, reencryptStream(fromKey, toKey, target.type === "db" ? formatEncryptionKey(target) : null), () => undefined);
    const failed = new Promise<never>((_, reject) => rekeyed.once("error", reject));
    try {
        const result = await Promise.race([
            dispatchStorage({action: "upload", data: {path: pathTo, file: rekeyed}, metadata}, undefined, storage.storageChannelId),
            failed,
        ]);
        if (result.success) return true;
        log.error({path: storage.path, error: result.error}, "Re-encrypted migration upload failed");
    } catch (error) {
        log.error({path: storage.path, error}, "Migration re-encryption failed");
    }
    rekeyed.destroy();
    await dispatchStorage({action: "delete", data: {path: pathTo}, metadata}, undefined, storage.storageChannelId).catch(() => undefined);
    return false;
}

export const migrationAction = userAction
    .metadata({audit: {code: 9011, input: (input) => ({backupIds: input?.backupIds}), target: {type: "database", id: (input) => input?.targetDatabaseId}}}).inputSchema(
    z.object({
        targetDatabaseId: z.string(),
        backupIds: z.array(z.string()),
    })
).action(async ({parsedInput}): Promise<ServerActionResult<{}>> => {

    const {targetDatabaseId, backupIds} = parsedInput;

    const selected = await db.query.backup.findMany({
        where: inArray(drizzleDb.schemas.backup.id, backupIds),
        with: {storages: true},
    });
    for (const databaseId of new Set([targetDatabaseId, ...selected.map((b) => b.databaseId)])) {
        try {
            await assertCanOperateDatabase(databaseId);
        } catch {
            throw new ForbiddenError("Not authorized");
        }
    }

    let hasError = false;

    try {

        const targetDatabase = await db.query.database.findFirst({
            where: and(
                eq(drizzleDb.schemas.database.id, targetDatabaseId),
                isNull(drizzleDb.schemas.database.deletedAt),
            ),
            with: {
                project: true,
                retentionPolicy: true,
                alertPolicies: true,
                storagePolicies: true,
                agent: {columns: {id: true, keyGeneration: true, version: true}},
            }
        });

        if (!targetDatabase) {
            return {
                success: false,
                actionError: {
                    message: "Unable to find target database",
                    status: 404,
                },
            };
        }

        if (selected.length !== backupIds.length) {
            return rejected("Some backups were not found");
        }

        if (selected.some((b) => b.storages.some((s) => isLive(s) && isReplica(s.engine)))) {
            return rejected("Sync and copy backups cannot be migrated.");
        }

        const targetIsPhysical = targetDatabase.backupEngine === "physical";
        if (selected.some((backup) => isPhysicalBackup(backup) !== targetIsPhysical)) {
            return rejected(targetIsPhysical
                ? "A source using the physical method only accepts physical backups."
                : "Physical backups can only be migrated to a source using the physical method.");
        }

        let backups = selected;
        if (targetIsPhysical) {
            const chainIds: string[] = [];
            for (const databaseId of new Set(selected.map((backup) => backup.databaseId))) {
                const {nodes, storages} = await loadChain(databaseId);
                const selectedIds = selected.filter((backup) => backup.databaseId === databaseId).map((backup) => backup.id);
                const ids = migrationChainIds(nodes, storages, selectedIds);
                if (!ids) {
                    return rejected("A selected backup cannot be migrated: its full backup or an earlier incremental is missing or failed.");
                }
                chainIds.push(...ids);
            }
            const chainBackups = await db.query.backup.findMany({
                where: inArray(drizzleDb.schemas.backup.id, chainIds),
                with: {storages: true},
            });
            backups = chainIds.flatMap((chainId) => chainBackups.filter((backup) => backup.id === chainId));
        }

        if (backups.some((backup) => !backup.storages.some(isUsable))) {
            return rejected("Some backups have no available copy to migrate.");
        }

        for (const storage of backups.flatMap((backup) => backup.storages.filter(isUsable))) {
            if (storage.engine !== "restic" && !await ownsBackupFile(storage)) return rejected(FOREIGN_FILE);
        }

        const snapshotSourceIds = [...new Set(backups
            .filter((backup) => backup.storages.some((storage) => isUsable(storage) && storage.engine === "restic"))
            .map((backup) => backup.databaseId))];
        const snapshotTarget = targetDatabase.agentDatabaseId && targetDatabase.agent
            ? {generatedId: targetDatabase.agentDatabaseId, agent: targetDatabase.agent}
            : null;
        const generatedIdByDatabaseId = new Map<string, string>();
        if (snapshotSourceIds.length > 0) {
            if (targetDatabase.backupEngine !== "restic") {
                return rejected("Snapshots can only be migrated to a source using the Snapshots method.");
            }
            const snapshotSources = await db.query.database.findMany({
                where: inArray(drizzleDb.schemas.database.id, snapshotSourceIds),
                columns: {id: true, agentDatabaseId: true},
            });
            for (const source of snapshotSources) {
                if (source.agentDatabaseId) generatedIdByDatabaseId.set(source.id, source.agentDatabaseId);
            }
            if (!snapshotTarget || generatedIdByDatabaseId.size !== snapshotSourceIds.length) {
                return rejected("The source or target of these snapshots has no agent.");
            }
            if ([...generatedIdByDatabaseId.values()].includes(snapshotTarget.generatedId)) {
                return rejected("Snapshots cannot be migrated to their own source.");
            }
        }

        const targetKey = targetDatabase.agentDatabaseId && targetDatabase.agent
            ? backupKeyFor(targetDatabase.agent, targetDatabase.agentDatabaseId)
            : null;
        if (!targetKey && backups.some((backup) => backup.storages.filter(isUsable).some(isEncryptedFile))) {
            return rejected("The target database has no backup key.");
        }
        const targetKid = targetKey && formatEncryptionKey(targetKey);
        const needsReencryption = (storage: BackupStorage) => isEncryptedFile(storage) && storage.encryptionKey !== targetKid;

        const migrations = backups.map((backup) => ({backup, migratedId: uuidv4()}));
        const snapshotCopies: SnapshotCopy[] = [];
        const queuedBackupIds = new Set<string>();
        const migratedIdBySourceId = new Map(migrations.map(({backup, migratedId}) => [backup.id, migratedId]));

        for (const {backup, migratedId} of migrations) {
            await db.insert(drizzleDb.schemas.backup).values({
                id: migratedId,
                status: "ongoing",
                databaseId: targetDatabaseId,
                fileSize: backup.fileSize,
                migrated: true,
                parentBackupId: backup.parentBackupId ? migratedIdBySourceId.get(backup.parentBackupId) ?? null : null,
            });
        }

        const copyMigration = async ({backup, migratedId}: (typeof migrations)[number]): Promise<boolean> => {
            const storageResults = await Promise.allSettled(
                backup.storages.filter(isUsable).map(async (storage) => {

                    const [backupStorage] = await db
                        .insert(drizzleDb.schemas.backupStorage)
                        .values({
                            backupId: migratedId,
                            storageChannelId: storage.storageChannelId,
                            status: "pending",
                            engine: storage.engine,
                            encryptionKey: isEncryptedFile(storage) ? targetKid : null,
                        })
                        .returning();

                    if (storage.engine === "restic") {
                        snapshotCopies.push({
                            migratedBackupId: migratedId,
                            targetRowId: backupStorage.id,
                            sourceRowId: storage.id,
                            snapshotId: storage.path ?? "",
                            channelId: storage.storageChannelId,
                            sourceGeneratedId: generatedIdByDatabaseId.get(backup.databaseId) ?? "",
                            size: storage.size ?? backup.fileSize,
                        });
                        queuedBackupIds.add(migratedId);
                        return {success: true};
                    }

                    const fileName = `${uuidv4()}${getBackupExtension(storage.path ?? "")}`;
                    const pathTo = `${getBackupFolderName()}/${getTodayISODate()}/${fileName}`;

                    try {
                        const result = targetKey && needsReencryption(storage)
                            ? {success: await reencryptCopy(storage, pathTo, targetKey)}
                            : await dispatchStorage(
                                {
                                    action: "copy",
                                    data: {
                                        from: storage.path ?? "",
                                        to: pathTo,
                                    },
                                    metadata: {
                                        storageId: storage.storageChannelId,
                                        fileKind: "backups",
                                    },
                                },
                                undefined,
                                storage.storageChannelId
                            );

                        if (!result.success) {
                            hasError = true;
                            throw new Error("dispatchStorage failed");
                        }

                        await db
                            .update(drizzleDb.schemas.backupStorage)
                            .set(
                                withUpdatedAt({
                                    status: "success",
                                    path: pathTo,
                                    size: backup.fileSize,
                                })
                            )
                            .where(eq(drizzleDb.schemas.backupStorage.id, backupStorage.id));

                        return {success: true};

                    } catch (error) {

                        hasError = true;

                        await db
                            .update(drizzleDb.schemas.backupStorage)
                            .set(
                                withUpdatedAt({
                                    status: "failed",
                                })
                            )
                            .where(eq(drizzleDb.schemas.backupStorage.id, backupStorage.id));

                        return {success: false};
                    }
                })
            );

            return storageResults.some(
                r => r.status === "rejected" || (r.status === "fulfilled" && !r.value.success)
            );
        };
        const copyFailures: boolean[] = [];
        for (const migration of migrations) copyFailures.push(await copyMigration(migration));

        const failedIds = new Set<string>();
        migrations.forEach(({backup, migratedId}, index) => {
            const migratedParentId = backup.parentBackupId ? migratedIdBySourceId.get(backup.parentBackupId) : undefined;
            if (copyFailures[index] || (migratedParentId && failedIds.has(migratedParentId))) failedIds.add(migratedId);
        });
        if (failedIds.size > 0) hasError = true;

        if (snapshotTarget && snapshotCopies.length > 0) {
            after(() => runSnapshotMigration(snapshotTarget, snapshotCopies));
        }

        for (const {migratedId} of migrations) {
            if (queuedBackupIds.has(migratedId)) continue;
            await db
                .update(drizzleDb.schemas.backup)
                .set(
                    withUpdatedAt({
                        status: failedIds.has(migratedId) ? "failed" : "success",
                    })
                )
                .where(eq(drizzleDb.schemas.backup.id, migratedId));
        }

        if (hasError) {
            return {
                success: false,
                actionError: {
                    message: failedIds.size > 0
                        ? `${failedIds.size} of ${backups.length} backup(s) could not be copied; they are marked as failed on the target database.`
                        : "Migration completed with errors",
                    status: 500,
                },
            };
        }

        return {
            success: true,
            value: {},
            actionSuccess: {
                message: snapshotSuccessMessage(backups.length - queuedBackupIds.size, queuedBackupIds.size)
                    ?? `${backups.length} backup(s) copied to the target database. Restore them from its backup list.`,
                messageParams: {},
            },
        };

    } catch (error) {
        return {
            success: false,
            actionError: {
                message: "Migration failed unexpectedly",
                status: 500,
                cause: error instanceof Error ? error.message : "Unknown error",
            },
        };
    }
});
