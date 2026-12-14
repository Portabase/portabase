CREATE TABLE "restic_repository_size" (
	"database_id" uuid NOT NULL,
	"storage_channel_id" uuid NOT NULL,
	"size" bigint NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	CONSTRAINT "restic_repository_size_database_id_storage_channel_id_pk" PRIMARY KEY("database_id","storage_channel_id")
);
--> statement-breakpoint
DROP MATERIALIZED VIEW "public"."mv_kpi_dbms_treemap";--> statement-breakpoint
DROP MATERIALIZED VIEW "public"."mv_kpi_storage_treemap";--> statement-breakpoint
ALTER TABLE "restic_repository_size" ADD CONSTRAINT "restic_repository_size_database_id_databases_id_fk" FOREIGN KEY ("database_id") REFERENCES "public"."databases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restic_repository_size" ADD CONSTRAINT "restic_repository_size_storage_channel_id_storage_channel_id_fk" FOREIGN KEY ("storage_channel_id") REFERENCES "public"."storage_channel"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE MATERIALIZED VIEW "public"."mv_kpi_dbms_treemap" AS (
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
                WHERE files_storage.backup_id = run.id AND files_storage.engine IN ('restic', 'sync', 'copy')
            ) THEN 0 ELSE run.file_size END AS total_bytes,
            1 AS backup_count
        FROM backups run
        WHERE run.status = 'success' AND run.deleted_at IS NULL AND run.file_size IS NOT NULL
        UNION ALL
        SELECT footprint.database_id, ROUND(AVG(footprint.total_bytes)), 0
        FROM (
    SELECT
        source.id AS database_id,
        run_storage.storage_channel_id,
        run_storage.engine,
        CASE
            WHEN source.deleted_at IS NOT NULL OR run_storage.engine NOT IN ('restic', 'sync', 'copy')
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
      AND (run.deleted_at IS NULL OR (run_storage.engine IN ('restic', 'sync', 'copy') AND source.deleted_at IS NULL))
    GROUP BY source.id, run_storage.storage_channel_id, run_storage.engine
) footprint
        WHERE footprint.engine IN ('restic', 'sync', 'copy')
        GROUP BY footprint.database_id, footprint.engine
    ) usage
    JOIN databases source ON source.id = usage.database_id
    
    GROUP BY source.dbms
    ORDER BY total_bytes DESC
);--> statement-breakpoint
CREATE MATERIALIZED VIEW "public"."mv_kpi_storage_treemap" AS (
    SELECT
        channel.id                  AS channel_id,
        channel.name                AS channel_name,
        channel.provider,
        SUM(footprint.total_bytes)  AS total_bytes,
        SUM(footprint.backup_count) AS backup_count
    FROM (
    SELECT
        source.id AS database_id,
        run_storage.storage_channel_id,
        run_storage.engine,
        CASE
            WHEN source.deleted_at IS NOT NULL OR run_storage.engine NOT IN ('restic', 'sync', 'copy')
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
      AND (run.deleted_at IS NULL OR (run_storage.engine IN ('restic', 'sync', 'copy') AND source.deleted_at IS NULL))
    GROUP BY source.id, run_storage.storage_channel_id, run_storage.engine
) footprint
    JOIN storage_channel channel ON channel.id = footprint.storage_channel_id
    
    GROUP BY channel.id, channel.name, channel.provider
    ORDER BY total_bytes DESC
);