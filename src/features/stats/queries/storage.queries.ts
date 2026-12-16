import "server-only";

import { db } from "@/db";
import { mvKpiStorageTreemap, storageTreemapSql } from "@/db/schema/16_dashboard-views";
import { desc, sql } from "drizzle-orm";
import {
  type DashboardScope,
  isEmptyScope,
  scopedDatabaseIds,
} from "@/features/stats/queries/scope.queries";

export type StorageTreemapRow = {
  channelId: string;
  channelName: string;
  provider: string;
  totalBytes: number;
  backupCount: number;
};

export async function getStorageTreemap(
  scope: DashboardScope,
): Promise<StorageTreemapRow[]> {
  if (isEmptyScope(scope)) return [];

  if (!scope) {
    const rows = await db
      .select()
      .from(mvKpiStorageTreemap)
      .orderBy(desc(mvKpiStorageTreemap.totalBytes));
    return rows.map((row) => ({
      channelId: row.channelId ?? "unknown",
      channelName: row.channelName ?? "unknown",
      provider: row.provider ?? "unknown",
      totalBytes: Number(row.totalBytes ?? 0),
      backupCount: Number(row.backupCount ?? 0),
    }));
  }

  const { rows } = await db.execute<{
    channel_id: string;
    channel_name: string;
    provider: string | null;
    total_bytes: string | null;
    backup_count: string;
  }>(storageTreemapSql(sql`footprint.database_id IN ${scopedDatabaseIds(scope)}`));

  return rows.map((row) => ({
    channelId: row.channel_id,
    channelName: row.channel_name,
    provider: row.provider ?? "unknown",
    totalBytes: Number(row.total_bytes ?? 0),
    backupCount: Number(row.backup_count),
  }));
}
