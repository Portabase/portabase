import "server-only";

import { db } from "@/db";
import { databaseFootprintSql } from "@/db/schema/16_dashboard-views";
import { sql } from "drizzle-orm";
import {
  type DashboardScope,
  isEmptyScope,
  scopedDatabaseIds,
} from "@/features/stats/queries/scope.queries";
import type { DashboardViewer } from "@/features/stats/types";
import {
  type DatabaseUsage,
  groupDatabaseUsage,
} from "@/features/stats/utils/database-usage";

export async function getDatabaseUsage(
  scope: DashboardScope,
  viewer: DashboardViewer,
): Promise<DatabaseUsage> {
  if (isEmptyScope(scope)) return groupDatabaseUsage([], viewer);

  const footprint = scope
    ? sql`(${databaseFootprintSql(sql`source.id IN ${scopedDatabaseIds(scope)}`)})`
    : sql.raw("mv_kpi_database_footprint");

  const { rows } = await db.execute<{
    database_id: string;
    total_bytes: string | null;
    backup_count: string | null;
    name: string;
    dbms: string;
    deleted: boolean;
    project_id: string | null;
    project_name: string | null;
    organization_id: string | null;
    organization_name: string | null;
    agent_organization_ids: string[];
  }>(sql`
    SELECT
        footprint.database_id,
        footprint.total_bytes,
        footprint.backup_count,
        source.name,
        source.dbms,
        source.deleted_at IS NOT NULL AS deleted,
        source.project_id,
        owning_project.name AS project_name,
        owning_project.organization_id,
        project_organization.name AS organization_name,
        ARRAY(
            SELECT owner.organization_id FROM agents owner
            WHERE owner.id = source.agent_id AND owner.organization_id IS NOT NULL
            UNION
            SELECT link.organization_id FROM organization_agents link
            WHERE link.agent_id = source.agent_id
        )::text[] AS agent_organization_ids
    FROM ${footprint} footprint
    JOIN databases source ON source.id = footprint.database_id
    LEFT JOIN projects owning_project ON owning_project.id = source.project_id
    LEFT JOIN organization project_organization ON project_organization.id = owning_project.organization_id
  `);

  return groupDatabaseUsage(
    rows.map((row) => ({
      databaseId: row.database_id,
      name: row.name,
      dbms: row.dbms,
      deleted: row.deleted,
      projectId: row.project_id,
      projectName: row.project_name,
      organizationId: row.organization_id,
      organizationName: row.organization_name,
      agentOrganizationIds: row.agent_organization_ids,
      totalBytes: Number(row.total_bytes ?? 0),
      backupCount: Number(row.backup_count ?? 0),
    })),
    viewer,
  );
}
