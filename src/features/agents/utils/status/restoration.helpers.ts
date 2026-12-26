import * as drizzleDb from "@/db";
import {db as dbClient} from "@/db";
import {Readable} from "node:stream";
import {and, eq, inArray} from "drizzle-orm";
import {logger} from "@/lib/logger";
import {sendNotificationsBackupRestore} from "@/features/notifications/utils/notifications.helpers";
import type {BackupStorage} from "@/db/schema/14_storage-backup";
import type {Agent} from "@/db/schema/08_agent";
import {agentSupportsLogStream, agentSupportsPhysical, agentSupportsRestic, MIN_LOG_STREAM_AGENT_VERSION, MIN_PHYSICAL_AGENT_VERSION, MIN_RESTIC_AGENT_VERSION} from "@/features/agents/utils/version";
import {encryptJsonGcm, encryptStorages, formatEncryptionKey} from "@/utils/status-crypto";
import {restoreKeyFor} from "@/features/agents/utils/restore-key";
import {resolveKeyRef} from "@/features/agents/utils/keys.server";
import {getBackupFolderName} from "@/utils/file-prefix";
import type {PingDatabaseStorageChannels} from "./storage-channels.helpers";
import {withUpdatedAt} from "@/db/utils";
import {StorageInput} from "@/features/storages/types";
import {dispatchStorage} from "@/features/storages/utils/storages.dispatch";
import {signBackupToken} from "@/features/storages/utils/backup-url";
import {getServerUrl} from "@/utils/get-server-url";
import {env} from "@/env.mjs";
import {isReplica} from "@/features/database/utils/backup-method";
import {ancestorsOf, missingLinkOnChannel} from "@/features/database/utils/physical-chain";
import {loadChain} from "@/features/database/services/physical-chain.service";
import {recordSystemEvent} from "@/features/audit/system";
import {FOREIGN_FILE, ownsBackupFile, ownsStoredFile} from "@/features/database/services/stored-file.service";
import {restoreEncryptionRequired, selectionForRestoration} from "@/features/database/services/log-archive.service";

const ARCHIVE_LINK_SECONDS = 60;
const PHYSICAL_CHAIN_LINK_SECONDS = 86400;
const LOG_ARCHIVE_LINK_SECONDS = 900;

const log = logger.child({module: "api/agent/status/restoration"});

export async function handleFailedRestoration(restorationId: string, databaseId: string, reason: string): Promise<void> {
    await recordSystemEvent(6103, {outcome: "failure", target: {type: "restoration", id: restorationId}, data: {error: reason}});
    try {
        await dbClient
            .insert(drizzleDb.schemas.jobLog)
            .values({
                backupId: null,
                restorationId,
                loggedAt: new Date(),
                entryType: "log",
                level: "error",
                message: reason,
                command: null,
                output: null,
                exitCode: null,
                durationMs: null,
            });

        const databaseWithPolicies = await dbClient.query.database.findFirst({
            where: eq(drizzleDb.schemas.database.id, databaseId),
            with: {alertPolicies: true, project: {with: {alertPolicies: true}}},
        });

        if (databaseWithPolicies) {
            await sendNotificationsBackupRestore(databaseWithPolicies, "error_restore");
        }
    } catch (err) {
        log.error({error: err, name: "handleFailedRestoration"}, "Failed to record restoration failure job log / notification");
    }
}


export async function buildResticRestore(
    backupStorage: BackupStorage,
    agentVersion: string | undefined,
    agentKey: Buffer | null,
): Promise<{ payload: Record<string, unknown> } | { error: string }> {
    if (!agentSupportsRestic(agentVersion)) {
        return {error: `Agent too old for snapshot restore (needs ${MIN_RESTIC_AGENT_VERSION} or later)`};
    }
    if (!agentKey) {
        return {error: "Agent key unavailable; cannot send the snapshot restore"};
    }
    try {
        const channel = await dbClient.query.storageChannel.findFirst({
            where: eq(drizzleDb.schemas.storageChannel.id, backupStorage.storageChannelId),
        });
        if (!channel) {
            return {error: "The storage channel of this snapshot no longer exists"};
        }
        const storage: PingDatabaseStorageChannels = {
            id: channel.id,
            provider: channel.provider,
            config: channel.config,
            folderName: getBackupFolderName(),
        };
        return {
            payload: {
                engine: "restic",
                snapshotId: backupStorage.path,
                storageCiphertext: encryptStorages([storage], agentKey),
            },
        };
    } catch (err) {
        return {error: `Snapshot restore payload could not be built: ${err instanceof Error ? err.message : String(err)}`};
    }
}

const missingBackupReason = (createdAt: Date) =>
    `The backup of ${createdAt.toISOString()} is missing on this storage; this restore cannot be rebuilt from it.`;

function reencryptedLink(agent: Agent, storageId: string, path: string, expiresInSeconds: number): string {
    const recipient = formatEncryptionKey({type: "agent", agentId: agent.id, generation: agent.keyGeneration}) ?? "";
    const expiresAt = Date.now() + expiresInSeconds * 1000;
    const params = new URLSearchParams({
        storageId,
        path,
        key: recipient,
        expires: String(expiresAt),
        token: signBackupToken(storageId, path, expiresAt, env.PROJECT_SECRET, recipient),
    });
    return `${(agent.overrideUrl ?? getServerUrl()).replace(/\/+$/, "")}/api/files/restore?${params}`;
}

export async function restoreAccess(
    row: {path: string | null; encryptionKey: string | null; storageChannelId: string},
    agent: Agent,
    agentVersion: string | undefined,
    agentKey: Buffer | null,
    expiresInSeconds: number,
): Promise<{ url?: string; keyCiphertext?: string } | { error: string }> {
    const decision = restoreKeyFor(row, {id: agent.id, keyGeneration: agent.keyGeneration, version: agentVersion});
    if (decision.kind === "refuse") return {error: decision.reason};
    if (decision.kind === "none" || !row.path) return {};
    if (decision.kind === "reencrypt") return {url: reencryptedLink(agent, row.storageChannelId, row.path, expiresInSeconds)};
    if (!agentKey) return {error: "Agent key unavailable; cannot send the decryption key"};
    return {keyCiphertext: encryptJsonGcm((await resolveKeyRef(decision.ref)).toString("base64"), agentKey)};
}

export async function buildPhysicalRestore(
    databaseId: string,
    backupStorage: BackupStorage,
    agent: Agent,
    agentVersion: string | undefined,
    agentKey: Buffer | null,
): Promise<{ payload: Record<string, unknown> } | { error: string }> {
    if (!agentSupportsPhysical(agentVersion)) {
        return {error: `Agent too old for physical restore (needs ${MIN_PHYSICAL_AGENT_VERSION} or later)`};
    }
    try {
        const channelId = backupStorage.storageChannelId;
        const {nodes, storages} = await loadChain(databaseId);
        const missingNode = missingLinkOnChannel(nodes, storages, backupStorage.backupId, channelId);
        if (missingNode) {
            return {error: missingBackupReason(missingNode.createdAt)};
        }
        const chain = ancestorsOf(nodes, backupStorage.backupId);
        const chainRows = await dbClient
            .select()
            .from(drizzleDb.schemas.backupStorage)
            .where(and(
                inArray(drizzleDb.schemas.backupStorage.backupId, chain.map((node) => node.id)),
                eq(drizzleDb.schemas.backupStorage.storageChannelId, channelId),
                eq(drizzleDb.schemas.backupStorage.status, "success"),
            ));
        const files: {url: string; size: number | null; keyCiphertext?: string}[] = [];
        for (const node of chain) {
            const chainRow = chainRows.find((row) => row.backupId === node.id && row.deletedAt === null && row.presence !== "missing" && row.path);
            if (!chainRow?.path) {
                return {error: missingBackupReason(node.createdAt)};
            }
            if (!await ownsBackupFile(chainRow)) return {error: FOREIGN_FILE};
            const signed = await dispatchStorage({
                action: "get",
                data: {path: chainRow.path, signedUrl: true, expiresInSeconds: PHYSICAL_CHAIN_LINK_SECONDS},
                metadata: {storageId: channelId, fileKind: "backups"},
            }, undefined, channelId);
            if (signed.file instanceof Readable) {
                signed.file.destroy();
            }
            if (!signed.success || !signed.url) {
                return {error: `Failed to get the download URL of the backup of ${node.createdAt.toISOString()}`};
            }
            const access = await restoreAccess(chainRow, agent, agentVersion, agentKey, PHYSICAL_CHAIN_LINK_SECONDS);
            if ("error" in access) {
                return {error: access.error};
            }
            files.push({url: signed.url, size: chainRow.size, ...access});
        }
        return {payload: {engine: "physical", files}};
    } catch (err) {
        return {error: `Physical restore payload could not be built: ${err instanceof Error ? err.message : String(err)}`};
    }
}

export async function prepareRestoration(
    databaseId: string,
    agent: Agent,
    agentVersion: string | undefined,
    agentKey: Buffer | null,
): Promise<{file: string | null; metaFile: string | null; size: number | null; enginePayload: Record<string, unknown> | null} | null> {
    const restoration = await dbClient.query.restoration.findFirst({
        where: and(eq(drizzleDb.schemas.restoration.databaseId, databaseId), eq(drizzleDb.schemas.restoration.status, "waiting")),
        with: {
            backupStorage: true,
        }
    })

    if (!restoration) return null;

    if (!restoration.backupStorage || restoration.backupStorage.status != "success" || !restoration.backupStorage.path) {
        return null;
    }

    const setStatus = (status: "failed" | "ongoing") => dbClient
        .update(drizzleDb.schemas.restoration)
        .set(withUpdatedAt({status}))
        .where(eq(drizzleDb.schemas.restoration.id, restoration.id));

    const fail = async (reason: string) => {
        await setStatus("failed");
        await handleFailedRestoration(restoration.id, databaseId, reason);
        return null;
    };

    if (isReplica(restoration.backupStorage.engine)) {
        return fail("A replica cannot be restored.");
    }

    if (restoration.backupStorage.engine === "restic") {
        const built = await buildResticRestore(restoration.backupStorage, agentVersion, agentKey);
        if ("error" in built) return fail(built.error);
        await setStatus("ongoing");
        return {file: null, metaFile: null, size: null, enginePayload: built.payload};
    }

    if (restoration.backupStorage.engine === "physical") {
        if (restoration.logReplay && !agentSupportsLogStream(agentVersion)) {
            return fail(`Agent too old for point-in-time restore (needs ${MIN_LOG_STREAM_AGENT_VERSION} or later)`);
        }
        const built = await buildPhysicalRestore(databaseId, restoration.backupStorage, agent, agentVersion, agentKey);
        if ("error" in built) return fail(built.error);
        if (!restoration.logReplay) {
            await setStatus("ongoing");
            return {file: null, metaFile: null, size: null, enginePayload: built.payload};
        }
        const selection = await selectionForRestoration(
            {...restoration, logEndPosition: null},
            restoration.backupStorage.storageChannelId,
        );
        if (!selection) return fail("The archived logs needed for this point in time restore are no longer available.");
        await dbClient
            .update(drizzleDb.schemas.restoration)
            .set(withUpdatedAt({logEndPosition: selection.endPosition.toString(), status: "ongoing"}))
            .where(eq(drizzleDb.schemas.restoration.id, restoration.id));
        const logs = {
            restorationId: restoration.id,
            count: selection.archives.length,
            targetAt: selection.recoveryTargetAt?.toISOString() ?? null,
            encryptionRequired: await restoreEncryptionRequired(databaseId),
        };
        return {file: null, metaFile: null, size: null, enginePayload: {...built.payload, logs}};
    }

    if (!await ownsBackupFile(restoration.backupStorage)) return fail(FOREIGN_FILE);

    const access = await restoreAccess(restoration.backupStorage, agent, agentVersion, agentKey, ARCHIVE_LINK_SECONDS);
    if ("error" in access) return fail(access.error);

    const input: StorageInput = {
        action: "get",
        data: {
            path: restoration.backupStorage.path,
            signedUrl: true,
        },
        metadata: {
            storageId: restoration.backupStorage.storageChannelId,
            fileKind: "backups"
        }
    };

    const inputMeta: StorageInput = {
        action: "get",
        data: {
            path: `${restoration.backupStorage.path}.meta`,
            signedUrl: true,
        },
        metadata: {
            storageId: restoration.backupStorage.storageChannelId,
            fileKind: "backups"
        }
    };

    let file: string | null;
    let metaFile: string | null;

    try {
        const result = await dispatchStorage(input, undefined, restoration.backupStorage.storageChannelId);
        const resultMeta = await dispatchStorage(inputMeta, undefined, restoration.backupStorage.storageChannelId);

        if (result.file && typeof (result.file as any).destroy === "function") {
            (result.file as any).destroy();
        }
        if (resultMeta.file && typeof (resultMeta.file as any).destroy === "function") {
            (resultMeta.file as any).destroy();
        }

        if (!result.success) {
            const errorMessage = "Failed to get backup URL";
            log.error({error: errorMessage, name: "prepareRestoration"}, "Restoration failed");
            return fail(errorMessage);
        }

        file = access.url ?? result.url ?? null;
        metaFile = resultMeta.url ?? null;
    } catch (err) {
        log.error({error: err, name: "prepareRestoration"}, "Restoration crashed unexpectedly");
        return fail("Restoration crashed unexpectedly");
    }

    await setStatus("ongoing");

    return {file, metaFile, size: restoration.backupStorage.size, enginePayload: access.keyCiphertext ? {keyCiphertext: access.keyCiphertext} : null};
}

export type LogArchiveFile = {
    url: string;
    size: number | null;
    keyCiphertext?: string;
    startPosition: string;
    endPosition: string;
};

export async function buildLogArchivePage(
    restoration: typeof drizzleDb.schemas.restoration.$inferSelect & {backupStorage: BackupStorage | null},
    agent: Agent,
    agentKey: Buffer | null,
    offset: number,
    limit: number,
): Promise<{files: LogArchiveFile[]} | {error: string}> {
    await dbClient
        .update(drizzleDb.schemas.restoration)
        .set(withUpdatedAt({}))
        .where(eq(drizzleDb.schemas.restoration.id, restoration.id));
    if (!restoration.backupStorage) return {error: "The base backup of this restoration is gone"};
    const channelId = restoration.backupStorage.storageChannelId;
    const selection = await selectionForRestoration(restoration, channelId);
    if (!selection) return {error: "The archived logs of this restoration are no longer available"};
    const page = selection.archives.slice(offset, offset + limit);
    if (page.length === 0) return {files: []};
    const usableCopies = new Map(selection.copyRows
        .filter((copy) => copy.storageChannelId === channelId && copy.status === "success" && copy.presence !== "missing" && copy.deletedAt === null)
        .map((copy) => [copy.logArchiveId, copy]));
    const agentVersion = agent.version ?? undefined;
    const files: LogArchiveFile[] = [];
    for (const archive of page) {
        const copy = usableCopies.get(archive.id);
        if (!copy?.path) return {error: "An archived log file is missing on this storage"};
        if (!restoration.databaseId || !await ownsStoredFile({databaseId: restoration.databaseId, path: copy.path, createdAt: copy.createdAt})) return {error: FOREIGN_FILE};
        const signed = await dispatchStorage({
            action: "get",
            data: {path: copy.path, signedUrl: true, expiresInSeconds: LOG_ARCHIVE_LINK_SECONDS},
            metadata: {storageId: channelId, fileKind: "backups"},
        }, undefined, channelId);
        if (signed.file instanceof Readable) signed.file.destroy();
        if (!signed.success || !signed.url) return {error: "Failed to get the download URL of an archived log file"};
        const access = await restoreAccess(copy, agent, agentVersion, agentKey, LOG_ARCHIVE_LINK_SECONDS);
        if ("error" in access) return {error: access.error};
        files.push({
            url: signed.url,
            size: copy.size,
            ...access,
            startPosition: archive.startPosition.toString(),
            endPosition: archive.endPosition.toString(),
        });
    }
    return {files};
}
