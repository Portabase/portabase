import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, notExists, or, type SQL, sql } from "drizzle-orm";
import { db } from "@/db";
import * as drizzleDb from "@/db";
import { logger } from "@/lib/logger";
import { expiredArchiveIds, type LogArchiveNode, type LogBase } from "@/features/database/utils/log-window";
import { deleteStoredFile } from "@/lib/tasks/database/utils/backup-delete.service";
import { ownsStoredFile } from "@/features/database/services/stored-file.service";

const log = logger.child({ module: "tasks/database/log-retention" });

const { backup, backupManifest, restoration, logArchive, logArchiveStorage } = drizzleDb.schemas;

const BATCH_SIZE = 500;
const FAILED_ARCHIVE_GRACE_MS = 60 * 60 * 1000;
const ABANDONED_AFTER_MS = 24 * 60 * 60 * 1000;

export async function hasLogArchives(databaseId: string) {
  const [row] = await db
    .select({ id: logArchive.id })
    .from(logArchive)
    .where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt)))
    .limit(1);
  return row !== undefined;
}

async function deleteArchives(databaseId: string, archiveIds: string[], guard: SQL | undefined) {
  const { removed, copies } = await db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: logArchive.id })
      .from(logArchive)
      .where(and(inArray(logArchive.id, archiveIds), guard))
      .orderBy(asc(logArchive.id))
      .for("update");
    if (locked.length === 0) return { removed: 0, copies: [] };
    const lockedIds = locked.map((row) => row.id);
    const removedCopies = await tx.delete(logArchiveStorage).where(inArray(logArchiveStorage.logArchiveId, lockedIds)).returning();
    await tx.delete(logArchive).where(inArray(logArchive.id, lockedIds));
    return { removed: lockedIds.length, copies: removedCopies };
  });
  let failures = 0;
  for (const copy of copies) {
    if (copy.status !== "success" || !copy.path || copy.deletedAt !== null) continue;
    if (!(await ownsStoredFile({ databaseId, path: copy.path, createdAt: copy.createdAt }))) {
      log.warn({ name: "deleteArchives", databaseId, logArchiveStorageId: copy.id }, "File of another source kept");
      continue;
    }
    const error = await deleteStoredFile(copy.storageChannelId, copy.path);
    if (error) failures++;
  }
  return { removed, failures };
}

async function deleteArchivesWhere(databaseId: string, condition: SQL | undefined) {
  let deleted = 0;
  let failures = 0;
  for (;;) {
    const batch = await db
      .select({ id: logArchive.id })
      .from(logArchive)
      .where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt), condition))
      .limit(BATCH_SIZE);
    if (batch.length === 0) break;
    const result = await deleteArchives(databaseId, batch.map((row) => row.id), condition);
    deleted += result.removed;
    failures += result.failures;
  }
  return { deleted, failures };
}

export async function purgeLogArchives(databaseId: string) {
  return deleteArchivesWhere(databaseId, undefined);
}

async function keptBasesOf(databaseId: string): Promise<LogBase[]> {
  const rows = await db
    .select({ backupId: backup.id, manifest: backupManifest })
    .from(backupManifest)
    .innerJoin(backup, eq(backup.id, backupManifest.backupId))
    .where(and(eq(backup.databaseId, databaseId), eq(backup.status, "success"), isNull(backup.deletedAt)));
  return rows.flatMap(({ backupId, manifest }) =>
    manifest.lineage && manifest.startPosition !== null && manifest.endPosition !== null && manifest.consistentAt
      ? [
          {
            backupId,
            lineage: manifest.lineage,
            epoch: manifest.logEpoch,
            startPosition: BigInt(manifest.startPosition),
            endPosition: BigInt(manifest.endPosition),
            consistentAt: manifest.consistentAt,
          },
        ]
      : [],
  );
}

async function oldestRunningBackupAt(databaseId: string) {
  const [row] = await db
    .select({ createdAt: backup.createdAt })
    .from(backup)
    .where(and(eq(backup.databaseId, databaseId), isNull(backup.deletedAt), inArray(backup.status, ["ongoing", "waiting"])))
    .orderBy(asc(backup.createdAt))
    .limit(1);
  return row?.createdAt ?? null;
}

async function keepAnchors(databaseId: string, keepAfter: Date | null): Promise<LogArchiveNode[]> {
  if (keepAfter === null) return [];
  const rows = await db
    .select({ lineage: logArchive.lineage, epoch: logArchive.epoch, firstKept: sql<string>`min(${logArchive.startPosition})` })
    .from(logArchive)
    .where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt), gt(logArchive.coveredUntil, keepAfter)))
    .groupBy(logArchive.lineage, logArchive.epoch);
  return rows.map((row) => ({
    id: `anchor:${row.epoch}:${row.lineage}`,
    lineage: row.lineage,
    epoch: row.epoch,
    startPosition: BigInt(row.firstKept),
    endPosition: BigInt(row.firstKept),
    coveredUntil: new Date(keepAfter.getTime() + 1),
    lastCommitAt: null,
    status: "success",
    deletedAt: null,
  }));
}

export async function enforceLogRetention(databaseId: string) {
  const [running] = await db
    .select({ id: restoration.id })
    .from(restoration)
    .where(and(eq(restoration.databaseId, databaseId), eq(restoration.status, "ongoing")))
    .limit(1);
  if (running) {
    log.info({ name: "enforceLogRetention", databaseId }, "Restoration ongoing; log retention skipped");
    return { deleted: 0, failures: 0 };
  }

  const [{ rulesReadAt: rulesReadAtRaw }] = (await db.execute(sql`select clock_timestamp() as "rulesReadAt"`)).rows as { rulesReadAt: Date | string }[];
  const rulesReadAt = new Date(rulesReadAtRaw);
  const keepAfter = await oldestRunningBackupAt(databaseId);
  const keptBases = await keptBasesOf(databaseId);
  const anchors = await keepAnchors(databaseId, keepAfter);

  const abandonedBefore = new Date(Date.now() - ABANDONED_AFTER_MS);
  const swept = await deleteArchivesWhere(
    databaseId,
    or(
      and(eq(logArchive.status, "failed"), lt(logArchive.updatedAt, new Date(Date.now() - FAILED_ARCHIVE_GRACE_MS))),
      and(eq(logArchive.status, "pending"), lt(logArchive.createdAt, abandonedBefore)),
    ),
  );
  let deleted = swept.deleted;
  let failures = swept.failures;

  let lastId: string | null = null;
  for (;;) {
    const rows: (typeof logArchive.$inferSelect)[] = await db
      .select()
      .from(logArchive)
      .where(
        and(
          eq(logArchive.databaseId, databaseId),
          isNull(logArchive.deletedAt),
          isNotNull(logArchive.coveredUntil),
          ne(logArchive.status, "pending"),
          lt(logArchive.createdAt, rulesReadAt),
          notExists(
            db
              .select({ id: logArchiveStorage.id })
              .from(logArchiveStorage)
              .where(
                and(
                  eq(logArchiveStorage.logArchiveId, logArchive.id),
                  eq(logArchiveStorage.status, "pending"),
                  isNull(logArchiveStorage.deletedAt),
                  gte(logArchiveStorage.createdAt, abandonedBefore),
                ),
              ),
          ),
          ...(lastId ? [gt(logArchive.id, lastId)] : []),
        ),
      )
      .orderBy(asc(logArchive.id))
      .limit(BATCH_SIZE);
    if (rows.length === 0) break;
    lastId = rows[rows.length - 1].id;
    const nodes: LogArchiveNode[] = rows.map((row) => ({
      id: row.id,
      lineage: row.lineage,
      epoch: row.epoch,
      startPosition: BigInt(row.startPosition),
      endPosition: BigInt(row.endPosition),
      coveredUntil: row.coveredUntil!,
      lastCommitAt: row.lastCommitAt,
      status: row.status,
      deletedAt: row.deletedAt,
    }));
    const expiredIds = expiredArchiveIds(keptBases, [...nodes, ...anchors], keepAfter);
    if (expiredIds.length === 0) continue;
    const result = await deleteArchives(databaseId, expiredIds, ne(logArchive.status, "pending"));
    deleted += result.removed;
    failures += result.failures;
  }

  log.info({ name: "enforceLogRetention", databaseId, deleted, failures }, "Log retention finished");
  return { deleted, failures };
}
