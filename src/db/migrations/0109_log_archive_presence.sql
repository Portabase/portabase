ALTER TABLE "log_archive_storage" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "log_archive_storage" ADD COLUMN "last_check_error" text;--> statement-breakpoint
CREATE INDEX "idx_log_archive_storage_presence_due" ON "log_archive_storage" USING btree ("presence","last_checked_at") WHERE deleted_at IS NULL AND status = 'success';