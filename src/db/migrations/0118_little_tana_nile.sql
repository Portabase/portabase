ALTER TABLE "databases" ADD COLUMN "backup_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "timezone" text;