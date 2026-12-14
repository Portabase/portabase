-- Snapshot, sync and copy runs stored the scanned or replica size, repeated by every run.
-- A run's size is what it wrote: the average size of its successful storages.
UPDATE "backups" SET "file_size" = "written"."size"
FROM (
  SELECT "backup_id", round(avg("size"))::bigint AS "size"
  FROM "backup_storage"
  WHERE "status" = 'success' AND "engine" IN ('restic', 'sync', 'copy')
  GROUP BY "backup_id"
) AS "written"
WHERE "backups"."id" = "written"."backup_id";--> statement-breakpoint
REFRESH MATERIALIZED VIEW "mv_kpi_evolution_monthly";--> statement-breakpoint
REFRESH MATERIALIZED VIEW "mv_kpi_dbms_treemap";
