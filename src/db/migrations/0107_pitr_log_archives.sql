CREATE TYPE "public"."log_stream_state" AS ENUM('starting', 'streaming', 'stalled', 'broken', 'stopped');--> statement-breakpoint
CREATE TABLE "log_archives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"lineage" text NOT NULL,
	"start_position" numeric(39, 0) NOT NULL,
	"end_position" numeric(39, 0) NOT NULL,
	"covered_until" timestamp with time zone,
	"last_commit_at" timestamp with time zone,
	"size" bigint,
	"status" "backup_storage_status" DEFAULT 'pending' NOT NULL,
	"gap_before" boolean DEFAULT false NOT NULL,
	"meta" jsonb,
	"updated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "log_archive_storage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"log_archive_id" uuid NOT NULL,
	"storage_channel_id" uuid NOT NULL,
	"status" "backup_storage_status" DEFAULT 'pending' NOT NULL,
	"path" text,
	"size" bigint,
	"presence" "backup_presence" DEFAULT 'unknown' NOT NULL,
	"encryption_key" text,
	"updated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "log_streams" (
	"database_id" uuid PRIMARY KEY NOT NULL,
	"state" "log_stream_state" DEFAULT 'starting' NOT NULL,
	"cursor_position" numeric(39, 0),
	"cursor_lineage" text,
	"cursor_covered_until" timestamp with time zone,
	"last_shipped_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"gap" jsonb,
	"updated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "backup_manifests" ADD COLUMN "lineage" text;--> statement-breakpoint
ALTER TABLE "backup_manifests" ADD COLUMN "start_position" numeric(39, 0);--> statement-breakpoint
ALTER TABLE "backup_manifests" ADD COLUMN "end_position" numeric(39, 0);--> statement-breakpoint
ALTER TABLE "backup_manifests" ADD COLUMN "consistent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "restorations" ADD COLUMN "log_replay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "restorations" ADD COLUMN "log_target_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "restorations" ADD COLUMN "log_end_position" numeric(39, 0);--> statement-breakpoint
ALTER TABLE "log_archives" ADD CONSTRAINT "log_archives_database_id_databases_id_fk" FOREIGN KEY ("database_id") REFERENCES "public"."databases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "log_archive_storage" ADD CONSTRAINT "log_archive_storage_log_archive_id_log_archives_id_fk" FOREIGN KEY ("log_archive_id") REFERENCES "public"."log_archives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "log_archive_storage" ADD CONSTRAINT "log_archive_storage_storage_channel_id_storage_channel_id_fk" FOREIGN KEY ("storage_channel_id") REFERENCES "public"."storage_channel"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "log_streams" ADD CONSTRAINT "log_streams_database_id_databases_id_fk" FOREIGN KEY ("database_id") REFERENCES "public"."databases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_log_archives_run" ON "log_archives" USING btree ("database_id","lineage","start_position") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "idx_log_archive_storage_archive" ON "log_archive_storage" USING btree ("log_archive_id");