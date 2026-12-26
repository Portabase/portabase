import { db } from "@/db";
import * as drizzleDb from "@/db";
import { and, eq, isNull } from "drizzle-orm";
import { withUpdatedAt } from "@/db/utils";
import type { BackupStorage } from "@/db/schema/14_storage-backup";
import { dispatchStorage } from "@/features/storages/utils/storages.dispatch";
import { forgetSnapshot } from "@/lib/restic";
import { logger } from "@/lib/logger";
import { isReplica } from "@/features/database/utils/backup-method";
import { descendantIdsOf } from "@/features/database/utils/physical-chain";
import { loadChain } from "@/features/database/services/physical-chain.service";
import { ownsBackupFile } from "@/features/database/services/stored-file.service";

const log = logger.child({ module: "tasks/database/backup-delete" });

export type DeleteBackupResult = {
  ok: boolean;
  error?: string;
  storageFailures: number;
};

async function softDeleteBackupStorage(id: string) {
  await db
    .update(drizzleDb.schemas.backupStorage)
    .set(withUpdatedAt({ deletedAt: new Date() }))
    .where(eq(drizzleDb.schemas.backupStorage.id, id));
}

export async function deleteStoredFile(storageChannelId: string, path: string): Promise<string | undefined> {
  try {
    const result = await dispatchStorage({ action: "delete", data: { path } }, undefined, storageChannelId);
    if (result.success) return undefined;
    log.error(
      { name: "deleteStoredFile", storageChannelId, path, provider: result.provider, cause: result.error },
      "Storage refused to delete a file",
    );
    return result.error ?? "storage refused the delete";
  } catch (error) {
    log.error({ name: "deleteStoredFile", storageChannelId, path, error }, "Storage delete threw");
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Deletes what one backup_storage row points at, then soft-deletes the row.
 * archive: the row goes first; a refused file delete only leaves an orphan (logged).
 * restic: the row stays live unless `forget` succeeds, so the next retention run
 * retries it. Snapshot data is only ever removed by forget/prune, never directly.
 * sync, copy: the row only; the replica is removed when the source is deleted.
 * `deleted: false` means the row is still live.
 */
export async function deleteBackupStorageObject(
  row: BackupStorage,
  generatedId: string | null,
): Promise<{ deleted: boolean; error?: string }> {
  if (isReplica(row.engine)) {
    // One replica is shared by every run of the source: deleting a row
    // (manually or by retention) never touches it.
    await softDeleteBackupStorage(row.id);
    return { deleted: true };
  }
  if (row.engine === "restic") {
    if (row.path) {
      if (!generatedId) {
        return { deleted: false, error: "The source has no generated id; its repository cannot be located." };
      }
      try {
        await forgetSnapshot(row.storageChannelId, generatedId, row.path);
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)) || "restic forget failed";
        log.error(
          { name: "deleteBackupStorageObject", backupStorageId: row.id, cause: message },
          "restic forget failed; row kept for the next retention run",
        );
        return { deleted: false, error: message };
      }
    }
    await softDeleteBackupStorage(row.id);
    return { deleted: true };
  }

  await softDeleteBackupStorage(row.id);
  if (row.status !== "success" || !row.path) return { deleted: true };
  if (!(await ownsBackupFile(row))) {
    log.warn({ name: "deleteBackupStorageObject", backupStorageId: row.id }, "File of another source kept");
    return { deleted: true };
  }

  const error = await deleteStoredFile(row.storageChannelId, row.path);
  return error ? { deleted: true, error } : { deleted: true };
}

export async function deleteBackupService(
  backupId: string,
  databaseId: string,
): Promise<DeleteBackupResult> {
  const backup = await db.query.backup.findFirst({
    where: and(
      eq(drizzleDb.schemas.backup.id, backupId),
      eq(drizzleDb.schemas.backup.databaseId, databaseId),
    ),
    with: { database: { columns: { agentDatabaseId: true, backupEngine: true } } },
  });

  if (!backup) {
    return { ok: false, error: "Backup not found.", storageFailures: 0 };
  }

  let storageFailures = 0;

  if (backup.database.backupEngine === "physical") {
    const { nodes } = await loadChain(databaseId);
    let descendantError: string | undefined;
    for (const descendantId of descendantIdsOf(nodes, backupId)) {
      const descendantResult = await deleteBackupService(descendantId, databaseId);
      storageFailures += descendantResult.storageFailures;
      if (!descendantResult.ok) descendantError ??= descendantResult.error ?? "A dependent backup could not be removed.";
    }
    if (descendantError) return { ok: false, error: descendantError, storageFailures };
  }

  const backupStorages = await db.query.backupStorage.findMany({
    where: and(
      eq(drizzleDb.schemas.backupStorage.backupId, backupId),
      isNull(drizzleDb.schemas.backupStorage.deletedAt),
    ),
  });

  let stillLive = false;
  let liveError: string | undefined;

  for (const backupStorage of backupStorages) {
    const result = await deleteBackupStorageObject(backupStorage, backup.database.agentDatabaseId);
    if (!result.deleted) {
      stillLive = true;
      liveError ??= result.error;
    } else if (result.error) storageFailures++;
  }

  // A live snapshot row keeps its backup live, so retention selects it again.
  if (stillLive) {
    return { ok: false, error: liveError || "A snapshot could not be removed.", storageFailures };
  }

  await db
    .update(drizzleDb.schemas.backup)
    .set(
      withUpdatedAt({
        deletedAt: new Date(),
        status: backup.status === "ongoing" ? "failed" : backup.status,
      }),
    )
    .where(
      and(
        eq(drizzleDb.schemas.backup.id, backupId),
        eq(drizzleDb.schemas.backup.databaseId, databaseId),
      ),
    );
  await db.delete(drizzleDb.schemas.backupManifest).where(eq(drizzleDb.schemas.backupManifest.backupId, backupId));

  return { ok: true, storageFailures };
}
