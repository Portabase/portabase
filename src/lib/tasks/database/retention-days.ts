import { db } from "@/db";
import { eq, lt, ne, and, isNull, desc, notInArray } from "drizzle-orm";
import * as drizzleDb from "@/db";
import { deleteBackupCronAction } from "@/lib/tasks/database/utils/delete";
import {deletableAfterRetention} from "@/features/database/utils/physical-chain";
import {loadChain} from "@/features/database/services/physical-chain.service";
import { logger } from "@/lib/logger";

const log = logger.child({ module: "tasks/database/retention-days" });

export async function enforceRetentionDays(databaseId: string, days: number) {
  log.info(
    { name: "enforceRetentionDays" },
    `Enforce Retention Days starting for ${databaseId}`,
  );

  const cutoff = new Date(Date.now() - days * 86400000);

  const newestSuccess = await db.query.backup.findFirst({
    where: and(
      eq(drizzleDb.schemas.backup.databaseId, databaseId),
      eq(drizzleDb.schemas.backup.status, "success"),
      isNull(drizzleDb.schemas.backup.deletedAt),
    ),
    orderBy: desc(drizzleDb.schemas.backup.createdAt),
    columns: { id: true },
  });

  const expiredBackups = await db.query.backup.findMany({
    where: and(
      eq(drizzleDb.schemas.backup.databaseId, databaseId),
      lt(drizzleDb.schemas.backup.createdAt, cutoff),
      isNull(drizzleDb.schemas.backup.deletedAt),
      notInArray(drizzleDb.schemas.backup.status, ["waiting", "ongoing"]),
      newestSuccess ? ne(drizzleDb.schemas.backup.id, newestSuccess.id) : undefined,
    ),
    with: {
      database: {
        with: {
          project: true,
        },
      },
    },
  });

  const { nodes } = await loadChain(databaseId);
  const deletableIds = new Set(
    deletableAfterRetention(nodes, expiredBackups.map((backup) => backup.id)),
  );

  for (const backup of expiredBackups.filter((expired) => deletableIds.has(expired.id))) {
    const result = await deleteBackupCronAction({
      backupId: backup.id,
      databaseId: backup.databaseId,
    });

    const inner = result?.data;
    if (inner?.success) {
      log.info(
        { name: "enforceRetentionDays" },
        `(databaseId:${backup.databaseId}) - (backupId: ${backup.id}) : successfully deleted`,
      );
    } else {
      log.info(
        { name: "enforceRetentionDays" },
        `(databaseId:${backup.databaseId}) - (backupId: ${backup.id}) : an error occurred - ${inner?.actionError?.message}`,
      );
    }
  }
}
