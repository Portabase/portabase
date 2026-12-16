CREATE TYPE "public"."audit_actor" AS ENUM('user', 'api_key', 'agent', 'system', 'anonymous');--> statement-breakpoint
CREATE TYPE "public"."audit_outcome" AS ENUM('started', 'success', 'failure', 'denied', 'interrupted');--> statement-breakpoint
CREATE TYPE "public"."audit_source" AS ENUM('ui', 'api', 'mcp', 'agent', 'system');--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"code" integer NOT NULL,
	"severity" "level" NOT NULL,
	"outcome" "audit_outcome" NOT NULL,
	"attempt_id" uuid,
	"actor_type" "audit_actor" NOT NULL,
	"actor_id" text,
	"actor_label" text,
	"organization_id" uuid,
	"target_type" text,
	"target_id" text,
	"target_label" text,
	"source" "audit_source" NOT NULL,
	"ip" text,
	"user_agent" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_seal" (
	"day" date PRIMARY KEY NOT NULL,
	"row_count" integer NOT NULL,
	"file_sha256" text NOT NULL,
	"prev_chain_sha256" text NOT NULL,
	"chain_sha256" text NOT NULL,
	"storage_channel_id" uuid,
	"storage_path" text,
	"uploaded_at" timestamp with time zone,
	"upload_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "audit_storage_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "audit_alert_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "audit_alert_codes" integer[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_audit_event_occurred" ON "audit_event" USING btree ("occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_audit_event_organization" ON "audit_event" USING btree ("organization_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_audit_event_actor" ON "audit_event" USING btree ("actor_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_audit_event_code" ON "audit_event" USING btree ("code","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_audit_event_attempt" ON "audit_event" USING btree ("attempt_id") WHERE "audit_event"."attempt_id" is not null;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_audit_storage_channel_id_storage_channel_id_fk" FOREIGN KEY ("audit_storage_channel_id") REFERENCES "public"."storage_channel"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_audit_alert_channel_id_notification_channel_id_fk" FOREIGN KEY ("audit_alert_channel_id") REFERENCES "public"."notification_channel"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE FUNCTION "audit_event_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' AND current_setting('portabase.audit_purge', true) = 'on' THEN
		RETURN OLD;
	END IF;
	RAISE EXCEPTION 'audit_event is append-only';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "audit_event_append_only" BEFORE UPDATE OR DELETE ON "audit_event" FOR EACH ROW EXECUTE FUNCTION "audit_event_guard"();--> statement-breakpoint
CREATE TRIGGER "audit_event_no_truncate" BEFORE TRUNCATE ON "audit_event" FOR EACH STATEMENT EXECUTE FUNCTION "audit_event_guard"();
