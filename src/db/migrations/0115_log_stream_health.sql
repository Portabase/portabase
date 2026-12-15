ALTER TABLE "log_streams" ADD COLUMN "health" jsonb;--> statement-breakpoint
ALTER TABLE "log_streams" ADD COLUMN "source_alert_at" timestamp with time zone;