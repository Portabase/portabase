import "server-only";

import { db } from "@/db";
import { dbmsTreemapSql, mvKpiDbmsTreemap } from "@/db/schema/16_dashboard-views";
import { desc, sql } from "drizzle-orm";
import {
  type DashboardScope,
  isEmptyScope,
  scopedDatabaseIds,
} from "@/features/stats/queries/scope.queries";

export type DbmsTreemapRow = {
  dbms: string;
  totalBytes: number;
  databaseCount: number;
  backupCount: number;
};

export async function getDbmsTreemap(
  scope: DashboardScope,
): Promise<DbmsTreemapRow[]> {
  if (isEmptyScope(scope)) return [];

  if (!scope) {
    const rows = await db
      .select()
      .from(mvKpiDbmsTreemap)
      .orderBy(desc(mvKpiDbmsTreemap.totalBytes));
    return rows.map((row) => ({
      dbms: row.dbms ?? "unknown",
      totalBytes: Number(row.totalBytes ?? 0),
      databaseCount: Number(row.databaseCount ?? 0),
      backupCount: Number(row.backupCount ?? 0),
    }));
  }

  const { rows } = await db.execute<{
    dbms: string | null;
    total_bytes: string | null;
    database_count: string;
    backup_count: string;
  }>(dbmsTreemapSql(sql`source.id IN ${scopedDatabaseIds(scope)}`));

  return rows.map((row) => ({
    dbms: row.dbms ?? "unknown",
    totalBytes: Number(row.total_bytes ?? 0),
    databaseCount: Number(row.database_count),
    backupCount: Number(row.backup_count),
  }));
}
