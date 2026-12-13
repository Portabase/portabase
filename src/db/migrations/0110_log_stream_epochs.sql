ALTER TABLE "backup_manifests" ADD COLUMN "log_epoch" uuid;--> statement-breakpoint
ALTER TABLE "log_archives" ADD COLUMN "epoch" uuid;--> statement-breakpoint
ALTER TABLE "log_archives" ADD COLUMN "tail_hash" text;--> statement-breakpoint
ALTER TABLE "log_streams" ADD COLUMN "epoch" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "log_streams" ADD COLUMN "cursor_tail_hash" text;--> statement-breakpoint
UPDATE "log_streams" SET "epoch" = md5("database_id"::text)::uuid;--> statement-breakpoint
UPDATE "log_archives" SET "epoch" = md5("database_id"::text)::uuid;--> statement-breakpoint
ALTER TABLE "log_archives" ALTER COLUMN "epoch" SET NOT NULL;--> statement-breakpoint
UPDATE "backup_manifests" SET "log_epoch" = md5("backups"."database_id"::text)::uuid
FROM "backups"
WHERE "backups"."id" = "backup_manifests"."backup_id"
  AND "backup_manifests"."lineage" IS NOT NULL
  AND (
    EXISTS (SELECT 1 FROM "log_archives" WHERE "log_archives"."database_id" = "backups"."database_id")
    OR EXISTS (SELECT 1 FROM "log_streams" WHERE "log_streams"."database_id" = "backups"."database_id")
  );
