ALTER TABLE "agents" ADD COLUMN "key_generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "backup_storage" ADD COLUMN "encryption_key" text;