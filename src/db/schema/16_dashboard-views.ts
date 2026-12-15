import {
  pgMaterializedView,
  bigint,
  numeric,
  timestamp,
  text,
  integer,
  uuid,
} from "drizzle-orm/pg-core";
import { type SQL, sql } from "drizzle-orm";

export const mvKpiBackupCounts = pgMaterializedView("mv_kpi_backup_counts", {
  availableCount: bigint("available_count", { mode: "number" }),
  totalDone: bigint("total_done", { mode: "number" }),
  possessionRatePct: numeric("possession_rate_pct"),
  singleton: integer("singleton"),
}).as(sql`
    SELECT
        COUNT(*) FILTER (WHERE status = 'success' AND deleted_at IS NULL)   AS available_count,
        COUNT(*) FILTER (WHERE status IN ('success', 'failed'))              AS total_done,
        ROUND(
            COUNT(*) FILTER (WHERE status = 'success' AND deleted_at IS NULL)::numeric
            / NULLIF(COUNT(*) FILTER (WHERE status IN ('success', 'failed')), 0) * 100, 1
        )                                                                    AS possession_rate_pct,
        1                                                                    AS singleton
    FROM backups
`);

export const mvKpiEvolutionMonthly = pgMaterializedView(
  "mv_kpi_evolution_monthly",
  {
    period: timestamp("period"),
    totalBytes: bigint("total_bytes", { mode: "number" }),
    successCount: bigint("success_count", { mode: "number" }),
    failedCount: bigint("failed_count", { mode: "number" }),
  },
).as(sql`
    SELECT
        DATE_TRUNC('day', created_at) AS period,
        COALESCE(
            SUM(file_size) FILTER (
                WHERE status = 'success' AND deleted_at IS NULL AND file_size IS NOT NULL
            ), 0
        )                                          AS total_bytes,
        COUNT(*) FILTER (WHERE status = 'success') AS success_count,
        COUNT(*) FILTER (WHERE status = 'failed')  AS failed_count
    FROM backups
    WHERE status IN ('success', 'failed')
    GROUP BY DATE_TRUNC('day', created_at)
    ORDER BY period ASC
`);

const FILES_ENGINES = sql.raw(`('restic', 'sync', 'copy')`);
const ONE_COPY_ENGINES = sql.raw(`('restic', 'sync', 'copy', 'wal')`);

const storageFootprint = sql`
    SELECT
        source.id AS database_id,
        run_storage.storage_channel_id,
        run_storage.engine::text AS engine,
        CASE
            WHEN source.deleted_at IS NOT NULL OR run_storage.engine NOT IN ${FILES_ENGINES}
                THEN SUM(run_storage.size)
            WHEN run_storage.engine = 'restic'
                THEN COALESCE(MAX(repository.size), 0) + COALESCE(SUM(run_storage.size) FILTER (
                    WHERE run.deleted_at IS NULL
                      AND (repository.measured_at IS NULL OR run_storage.created_at > repository.measured_at)
                ), 0)
            ELSE COALESCE(
                (ARRAY_AGG((run_storage.stats ->> 'replicaBytes')::bigint ORDER BY run_storage.created_at DESC)
                    FILTER (WHERE run_storage.stats ->> 'replicaBytes' IS NOT NULL))[1],
                SUM(run_storage.size) FILTER (WHERE run.deleted_at IS NULL)
            )
        END AS total_bytes,
        COUNT(run_storage.id) FILTER (WHERE run.deleted_at IS NULL) AS backup_count
    FROM backup_storage run_storage
    JOIN backups run ON run.id = run_storage.backup_id
    JOIN databases source ON source.id = run.database_id
    LEFT JOIN restic_repository_size repository
        ON repository.database_id = source.id AND repository.storage_channel_id = run_storage.storage_channel_id
    WHERE run_storage.status = 'success' AND run_storage.size IS NOT NULL
      AND (run.deleted_at IS NULL OR (run_storage.engine IN ${FILES_ENGINES} AND source.deleted_at IS NULL))
    GROUP BY source.id, run_storage.storage_channel_id, run_storage.engine
    UNION ALL
    SELECT
        archive.database_id,
        archive_copy.storage_channel_id,
        'wal'::text AS engine,
        SUM(archive_copy.size) AS total_bytes,
        0 AS backup_count
    FROM log_archive_storage archive_copy
    JOIN log_archives archive ON archive.id = archive_copy.log_archive_id
    WHERE archive_copy.status = 'success' AND archive_copy.size IS NOT NULL
      AND archive_copy.deleted_at IS NULL AND archive.deleted_at IS NULL
    GROUP BY archive.database_id, archive_copy.storage_channel_id
`;

const whereScope = (scope?: SQL) => (scope ? sql`WHERE ${scope}` : sql``);

export const storageTreemapSql = (scope?: SQL) => sql`
    SELECT
        channel.id                  AS channel_id,
        channel.name                AS channel_name,
        channel.provider,
        SUM(footprint.total_bytes)  AS total_bytes,
        SUM(footprint.backup_count) AS backup_count
    FROM (${storageFootprint}) footprint
    JOIN storage_channel channel ON channel.id = footprint.storage_channel_id
    ${whereScope(scope)}
    GROUP BY channel.id, channel.name, channel.provider
    ORDER BY total_bytes DESC
`;

export const dbmsTreemapSql = (scope?: SQL) => sql`
    SELECT
        source.dbms,
        SUM(usage.total_bytes)    AS total_bytes,
        COUNT(DISTINCT source.id) AS database_count,
        SUM(usage.backup_count)   AS backup_count
    FROM (
        SELECT
            run.database_id,
            CASE WHEN EXISTS (
                SELECT 1 FROM backup_storage files_storage
                WHERE files_storage.backup_id = run.id AND files_storage.engine IN ${FILES_ENGINES}
            ) THEN 0 ELSE run.file_size END AS total_bytes,
            1 AS backup_count
        FROM backups run
        WHERE run.status = 'success' AND run.deleted_at IS NULL AND run.file_size IS NOT NULL
        UNION ALL
        SELECT footprint.database_id, ROUND(AVG(footprint.total_bytes)), 0
        FROM (${storageFootprint}) footprint
        WHERE footprint.engine IN ${ONE_COPY_ENGINES}
        GROUP BY footprint.database_id, footprint.engine
    ) usage
    JOIN databases source ON source.id = usage.database_id
    ${whereScope(scope)}
    GROUP BY source.dbms
    ORDER BY total_bytes DESC
`;

export const mvKpiStorageTreemap = pgMaterializedView(
  "mv_kpi_storage_treemap",
  {
    channelId: uuid("channel_id"),
    channelName: text("channel_name"),
    provider: text("provider"),
    totalBytes: bigint("total_bytes", { mode: "number" }),
    backupCount: bigint("backup_count", { mode: "number" }),
  },
).as(storageTreemapSql());

export const mvKpiDbmsTreemap = pgMaterializedView("mv_kpi_dbms_treemap", {
  dbms: text("dbms"),
  totalBytes: bigint("total_bytes", { mode: "number" }),
  databaseCount: bigint("database_count", { mode: "number" }),
  backupCount: bigint("backup_count", { mode: "number" }),
}).as(dbmsTreemapSql());
