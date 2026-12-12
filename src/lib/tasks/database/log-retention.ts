import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import * as drizzleDb from "@/db";
import { withUpdatedAt } from "@/db/utils";
import { logger } from "@/lib/logger";
import { expiredArchiveIds, type LogArchiveNode, type LogBase } from "@/features/database/utils/log-window";
import { deleteStoredFile } from "@/lib/tasks/database/utils/backup-delete.service";

const log = logger.child({ module: "tasks/database/log-retention" });

const { backup, backupManifest, restoration, logArchive, logArchiveStorage } = drizzleDb.schemas;

const BATCH_SIZE = 500;
const FAILED_ARCHIVE_GRACE_MS = 60 * 60 * 1000;
const ANCHOR_ID = "";

export async function hasLogArchives(databaseId: string) {
  const [row] = await db
    .select({ id: logArchive.id })
    .from(logArchive)
    .where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt)))
    .limit(1);
  return row !== undefined;
}

async function deleteArchives(archiveIds: string[]) {
  let failures = 0;
  const copies = await db
    .select()
    .from(logArchiveStorage)
    .where(and(inArray(logArchiveStorage.logArchiveId, archiveIds), isNull(logArchiveStorage.deletedAt)));
  for (const copy of copies) {
    if (copy.status !== "success" || !copy.path) continue;
    const error = await deleteStoredFile(copy.storageChannelId, copy.path);
    if (error) failures++;
  }
  const deletedAt = new Date();
  await db
    .update(logArchiveStorage)
    .set(withUpdatedAt({ deletedAt }))
    .where(and(inArray(logArchiveStorage.logArchiveId, archiveIds), isNull(logArchiveStorage.deletedAt)));
  await db
    .update(logArchive)
    .set(withUpdatedAt({ deletedAt }))
    .where(inArray(logArchive.id, archiveIds));
  return failures;
}

async function deleteAll(databaseId: string, extra: ReturnType<typeof and>) {
  let deleted = 0;
  let failures = 0;
  for (;;) {
    const batch = await db
      .select({ id: logArchive.id })
      .from(logArchive)
      .where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt), extra))
      .limit(BATCH_SIZE);
    if (batch.length === 0) break;
    failures += await deleteArchives(batch.map((row) => row.id));
    deleted += batch.length;
  }
  return { deleted, failures };
}

export async function purgeLogArchives(databaseId: string) {
  return deleteAll(databaseId, undefined);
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
    .select({ lineage: logArchive.lineage, firstKept: sql<string>`min(${logArchive.startPosition})` })
    .from(logArchive)
    .where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt), gt(logArchive.coveredUntil, keepAfter)))
    .groupBy(logArchive.lineage);
  return rows.map((row) => ({
    id: ANCHOR_ID,
    lineage: row.lineage,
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

  const failedArchives = await deleteAll(
    databaseId,
    and(eq(logArchive.status, "failed"), lt(logArchive.updatedAt, new Date(Date.now() - FAILED_ARCHIVE_GRACE_MS))),
  );
  let deleted = failedArchives.deleted;
  let failures = failedArchives.failures;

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
      startPosition: BigInt(row.startPosition),
      endPosition: BigInt(row.endPosition),
      coveredUntil: row.coveredUntil!,
      lastCommitAt: row.lastCommitAt,
      status: row.status,
      deletedAt: row.deletedAt,
    }));
    const expiredIds = expiredArchiveIds(keptBases, [...nodes, ...anchors], keepAfter).filter((id) => id !== ANCHOR_ID);
    if (expiredIds.length === 0) continue;
    failures += await deleteArchives(expiredIds);
    deleted += expiredIds.length;
  }

  log.info({ name: "enforceLogRetention", databaseId, deleted, failures }, "Log retention finished");
  return { deleted, failures };
}
