import "server-only";
import {and, eq, inArray, isNull} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {withUpdatedAt} from "@/db/utils";
import {copySnapshotsToDatabase, forgetSnapshot} from "@/lib/restic";
import {backupKeyFor} from "@/features/agents/utils/restore-key";
import {resolveKeyRef} from "@/features/agents/utils/keys.server";
import {deriveResticPassword} from "@/utils/status-crypto";
import {logger} from "@/lib/logger";

const log = logger.child({module: "migration"});

export type SnapshotCopy = {
    migratedBackupId: string;
    targetRowId: string;
    sourceRowId: string;
    snapshotId: string;
    channelId: string;
    sourceGeneratedId: string;
    size: number | null;
};

type MigrationTarget = {
    generatedId: string;
    agent: {id: string; keyGeneration: number; version: string | null};
};

async function copyGroups(target: MigrationTarget, copies: SnapshotCopy[]): Promise<Map<string, string>> {
    const initPassword = deriveResticPassword(
        await resolveKeyRef(backupKeyFor(target.agent, target.generatedId)),
        target.generatedId,
    );
    const snapshotIdByTargetRowId = new Map<string, string>();
    const groups = Map.groupBy(copies, (copy) => `${copy.channelId}:${copy.sourceGeneratedId}`);
    for (const group of groups.values()) {
        const [{channelId, sourceGeneratedId}] = group;
        const startedAt = Date.now();
        try {
            const copied = await copySnapshotsToDatabase(
                channelId,
                sourceGeneratedId,
                {generatedId: target.generatedId, initPassword},
                group,
            );
            for (const [targetRowId, snapshotId] of copied) snapshotIdByTargetRowId.set(targetRowId, snapshotId);
            log.info(
                {channelId, copied: copied.size, failed: group.length - copied.size, durationMs: Date.now() - startedAt},
                "Snapshot migration finished on a storage",
            );
        } catch (error) {
            log.error({channelId, error, durationMs: Date.now() - startedAt}, "Snapshot migration failed on a storage");
        }
    }
    return snapshotIdByTargetRowId;
}

async function settleBackup(
    target: MigrationTarget,
    migratedBackupId: string,
    backupCopies: SnapshotCopy[],
    snapshotIdByTargetRowId: Map<string, string>,
): Promise<void> {
    const {backup, backupStorage} = drizzleDb.schemas;
    const copiedRowIds = backupCopies.map((copy) => copy.targetRowId);
    const storageRows = await db.query.backupStorage.findMany({
        where: eq(backupStorage.backupId, migratedBackupId),
        columns: {id: true, status: true},
    });
    const allSucceeded =
        backupCopies.every((copy) => snapshotIdByTargetRowId.has(copy.targetRowId)) &&
        storageRows.filter((row) => !copiedRowIds.includes(row.id)).every((row) => row.status === "success");

    const settled = await db
        .update(backup)
        .set(withUpdatedAt({status: allSucceeded ? "success" : "failed"}))
        .where(and(eq(backup.id, migratedBackupId), eq(backup.status, "ongoing"), isNull(backup.deletedAt)))
        .returning({id: backup.id});

    if (settled.length === 0 || !allSucceeded) {
        await db
            .update(backupStorage)
            .set(withUpdatedAt({status: "failed"}))
            .where(inArray(backupStorage.id, copiedRowIds));
        for (const copy of backupCopies) {
            const snapshotId = snapshotIdByTargetRowId.get(copy.targetRowId);
            if (!snapshotId) continue;
            await forgetSnapshot(copy.channelId, target.generatedId, snapshotId).catch((error) =>
                log.error({channelId: copy.channelId, snapshotId, error}, "Copied snapshot of a failed or removed backup could not be forgotten"),
            );
        }
        log.warn({migratedBackupId}, "Migrated backup failed or was removed during the copy; its copied snapshots were forgotten");
        return;
    }

    for (const copy of backupCopies) {
        const snapshotId = snapshotIdByTargetRowId.get(copy.targetRowId);
        await db
            .update(backupStorage)
            .set(withUpdatedAt(snapshotId ? {status: "success", path: snapshotId, size: copy.size} : {status: "failed"}))
            .where(eq(backupStorage.id, copy.targetRowId));
    }
}

export async function runSnapshotMigration(target: MigrationTarget, copies: SnapshotCopy[]): Promise<void> {
    try {
        const snapshotIdByTargetRowId = await copyGroups(target, copies);
        for (const [migratedBackupId, backupCopies] of Map.groupBy(copies, (copy) => copy.migratedBackupId)) {
            await settleBackup(target, migratedBackupId, backupCopies, snapshotIdByTargetRowId);
        }
    } catch (error) {
        log.error({error}, "Snapshot migration failed");
    }
}
