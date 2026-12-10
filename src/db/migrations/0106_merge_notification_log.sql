INSERT INTO "audit_event" ("id", "occurred_at", "code", "severity", "outcome", "actor_type", "actor_label", "organization_id", "target_type", "target_id", "target_label", "source", "data")
SELECT
	"id",
	"sent_at",
	CASE WHEN "success" THEN 8501 ELSE 8502 END,
	"level",
	CASE WHEN "success" THEN 'success'::"audit_outcome" ELSE 'failure'::"audit_outcome" END,
	'system',
	'system',
	"organization_id",
	'notification_channel',
	"channel_id"::text,
	"provider_name",
	'system',
	jsonb_strip_nulls(jsonb_build_object(
		'notification', jsonb_strip_nulls(jsonb_build_object(
			'event', "event",
			'provider', "provider",
			'providerName', "provider_name",
			'title', "title",
			'message', "message",
			'payload', "payload",
			'providerResponse', "provider_response",
			'policyId', "policy_id"
		)),
		'error', "error"
	))
FROM "notification_log";--> statement-breakpoint
DROP TABLE "notification_log" CASCADE;
