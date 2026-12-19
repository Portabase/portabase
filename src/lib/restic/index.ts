import "server-only";
import {and, eq, inArray} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {getAgentKey, getDatabaseBackupKey, getLegacyMasterKey} from "@/features/agents/utils/keys.server";
import {deriveResticPassword} from "@/utils/status-crypto";
import {toRcloneTarget} from "@/features/channel/components/storages/rclone/target";
import type {RcloneConfig} from "@/features/channel/components/storages/rclone/types";
import type {StorageProviderKind} from "@/features/storages/types";
import {getBackupFolderName} from "@/utils/file-prefix";
import {isUUID} from "@/utils/text";
import {logger} from "@/lib/logger";
import {
    copySnapshots,
    forget,
    forgetMany,
    initFromSource,
    listSnapshots,
    MIGRATION_RETRY_LOCK,
    repoAccess,
    retagSnapshot,
    WrongPasswordError,
    orphanSnapshotIds,
    prune,
    purge,
    repoSize,
    snapshotRowIds,
    withResticRepo,
    firstAccepted,
    type ResticRepo,
} from "@/lib/restic/repo";

const log = logger.child({module: "lib/restic"});

async function resticPasswords(generatedId: string): Promise<string[]> {
    const row = await db.query.database.findFirst({
        where: eq(drizzleDb.schemas.database.agentDatabaseId, generatedId),
        columns: {id: true},
        with: {agent: {columns: {id: true, keyGeneration: true}}},
    });
    const agent = row?.agent;
    const current = agent ? await getAgentKey(agent) : await getLegacyMasterKey();
    const older = agent
        ? await Promise.all(Array.from({length: agent.keyGeneration}, (_, generation) => getAgentKey(agent, agent.keyGeneration - 1 - generation)))
        : [];
    const keys = [current, await getDatabaseBackupKey(generatedId), ...older];
    return keys.map((key) => deriveResticPassword(key, generatedId));
}

async function withChannelRclone<T>(channelId: string, fn: (rclone: RcloneConfig) => Promise<T>): Promise<T> {
    const channel = await db.query.storageChannel.findFirst({
        where: eq(drizzleDb.schemas.storageChannel.id, channelId),
    });
    if (!channel) throw new Error(`storage channel ${channelId} not found`);
    const target = await toRcloneTarget(channel.provider as StorageProviderKind, channel.config);
    try {
        return await fn(target.rclone);
    } finally {
        target.cleanup();
    }
}

async function onChannelRepo<T>(
    channelId: string,
    generatedId: string,
    fn: (repo: ResticRepo) => Promise<T>,
): Promise<T> {
    return withChannelRclone(channelId, async (rclone) => {
        const passwords = await resticPasswords(generatedId);
        return firstAccepted(passwords, (password) =>
            withResticRepo(rclone, getBackupFolderName(), generatedId, password, fn),
        );
    });
}

export async function forgetSnapshot(channelId: string, generatedId: string, snapshotId: string): Promise<void> {
    const outcome = await onChannelRepo(channelId, generatedId, (repo) => forget(repo, snapshotId));
    if (outcome === "repository-missing") {
        log.warn(
            {channelId, generatedId, snapshotId},
            "restic repository not found; snapshot row released without forget (check the channel path / BACKUP_FOLDER_NAME)",
        );
    }
}

export const pruneRepo = (channelId: string, generatedId: string) =>
    onChannelRepo(channelId, generatedId, prune);

export const measureRepo = (channelId: string, generatedId: string) =>
    onChannelRepo(channelId, generatedId, repoSize);

export const purgeRepo = (channelId: string, generatedId: string) =>
    onChannelRepo(channelId, generatedId, purge);

/**
 * Local repositories only (append-only for agents, spec B): forgets the snapshots the
 * agent could not discard after a failed run. Returns how many were forgotten.
 */
export const forgetOrphanSnapshots = (channelId: string, generatedId: string) =>
    onChannelRepo(channelId, generatedId, async (repo) => {
        const snapshots = await listSnapshots(repo);
        const rowIds = snapshotRowIds(snapshots).filter(isUUID);
        if (rowIds.length === 0) return 0;
        const {backupStorage} = drizzleDb.schemas;
        const failed = await db.query.backupStorage.findMany({
            where: and(inArray(backupStorage.id, rowIds), eq(backupStorage.status, "failed")),
            columns: {id: true},
        });
        const orphans = orphanSnapshotIds(snapshots, new Set(failed.map((r) => r.id)));
        await forgetMany(repo, orphans);
        return orphans.length;
    });

export type SnapshotCopyRow = {sourceRowId: string; targetRowId: string; snapshotId: string};

type SourceRepo = {generatedId: string; password: string};

async function openTargetRepo(
    rclone: RcloneConfig,
    folderName: string,
    target: {generatedId: string; initPassword: string},
    from: SourceRepo,
): Promise<string> {
    const access = await withResticRepo(rclone, folderName, target.generatedId, target.initPassword, repoAccess).catch(
        (error) => {
            if (error instanceof WrongPasswordError) return "wrong-password" as const;
            throw error;
        },
    );
    if (access === "ok") return target.initPassword;
    if (access === "missing") {
        const created = await withResticRepo(rclone, folderName, target.generatedId, target.initPassword, initFromSource, {from}).then(
            () => true,
            (error) => {
                log.warn({generatedId: target.generatedId, error}, "restic init of the target repository failed; opening it again");
                return false;
            },
        );
        if (created) return target.initPassword;
    }
    return firstAccepted(await resticPasswords(target.generatedId), async (password) => {
        const state = await withResticRepo(rclone, folderName, target.generatedId, password, repoAccess);
        if (state === "missing") throw new Error("target restic repository could not be created");
        return password;
    });
}

export async function copySnapshotsToDatabase(
    channelId: string,
    sourceGeneratedId: string,
    target: {generatedId: string; initPassword: string},
    rows: SnapshotCopyRow[],
): Promise<Map<string, string>> {
    const folderName = getBackupFolderName();
    return withChannelRclone(channelId, async (rclone) => {
        const source = await firstAccepted(await resticPasswords(sourceGeneratedId), (password) =>
            withResticRepo(rclone, folderName, sourceGeneratedId, password, async (repo) => {
                if ((await repoAccess(repo)) === "missing") throw new Error("source restic repository not found");
                return {password, snapshotIds: new Set((await listSnapshots(repo)).map((snapshot) => snapshot.id))};
            }),
        );
        const from = {generatedId: sourceGeneratedId, password: source.password};
        const targetPassword = await openTargetRepo(rclone, folderName, target, from);
        const copied = new Map<string, string>();
        const available = rows.filter((row) => source.snapshotIds.has(row.snapshotId));
        for (const row of rows.filter((row) => !available.includes(row))) {
            log.warn({channelId, targetRowId: row.targetRowId, snapshotId: row.snapshotId}, "Snapshot to migrate no longer exists in the source repository");
        }
        if (available.length === 0) return copied;
        await withResticRepo(
            rclone,
            folderName,
            target.generatedId,
            targetPassword,
            async (repo) => {
                const run = await copySnapshots(repo, [...new Set(available.map((row) => row.snapshotId))]);
                if (run.code !== 0) {
                    log.warn({channelId, code: run.code, stderr: run.stderr.split("\n").slice(-5).join(" | ")}, "restic copy did not finish");
                }
                for (const row of available) {
                    try {
                        // ponytail: a copy left by a crash before its retag keeps the source row tag until the same snapshot is migrated again.
                        const snapshotId = await retagSnapshot(repo, row.sourceRowId, row.targetRowId);
                        if (snapshotId) copied.set(row.targetRowId, snapshotId);
                        else log.warn({channelId, targetRowId: row.targetRowId}, "Copied snapshot not found in the target repository");
                    } catch (error) {
                        log.error({channelId, targetRowId: row.targetRowId, error}, "Copied snapshot could not be tagged");
                    }
                }
            },
            {retryLock: MIGRATION_RETRY_LOCK, from},
        );
        return copied;
    });
}
