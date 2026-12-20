CREATE INDEX "idx_job_log_backup" ON "job_log" USING btree ("backup_id");--> statement-breakpoint
CREATE INDEX "idx_job_log_restoration" ON "job_log" USING btree ("restoration_id");