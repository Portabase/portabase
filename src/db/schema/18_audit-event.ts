import {date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid} from "drizzle-orm/pg-core";
import {sql} from "drizzle-orm";

export const levelEnum = pgEnum("level", ["critical", "warning", "info"]);
export const auditOutcomeEnum = pgEnum("audit_outcome", ["started", "success", "failure", "denied", "interrupted"]);
export const auditActorEnum = pgEnum("audit_actor", ["user", "api_key", "agent", "system", "anonymous"]);
export const auditSourceEnum = pgEnum("audit_source", ["ui", "api", "mcp", "agent", "system"]);

export const auditEvent = pgTable("audit_event", {
    id: uuid("id").primaryKey().defaultRandom(),
    occurredAt: timestamp("occurred_at", {withTimezone: true}).defaultNow().notNull(),
    code: integer("code").notNull(),
    severity: levelEnum("severity").notNull(),
    outcome: auditOutcomeEnum("outcome").notNull(),
    attemptId: uuid("attempt_id"),
    actorType: auditActorEnum("actor_type").notNull(),
    actorId: text("actor_id"),
    actorLabel: text("actor_label"),
    organizationId: uuid("organization_id"),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    source: auditSourceEnum("source").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    data: jsonb("data").$type<Record<string, unknown>>().default({}).notNull(),
}, (table) => [
    index("idx_audit_event_occurred").on(table.occurredAt.desc(), table.id.desc()),
    index("idx_audit_event_organization").on(table.organizationId, table.occurredAt.desc()),
    index("idx_audit_event_actor").on(table.actorId, table.occurredAt.desc()),
    index("idx_audit_event_code").on(table.code, table.occurredAt.desc()),
    index("idx_audit_event_attempt").on(table.attemptId).where(sql`${table.attemptId} is not null`),
]);

export const auditSeal = pgTable("audit_seal", {
    day: date("day", {mode: "string"}).primaryKey(),
    rowCount: integer("row_count").notNull(),
    fileSha256: text("file_sha256").notNull(),
    prevChainSha256: text("prev_chain_sha256").notNull(),
    chainSha256: text("chain_sha256").notNull(),
    storageChannelId: uuid("storage_channel_id"),
    storagePath: text("storage_path"),
    uploadedAt: timestamp("uploaded_at", {withTimezone: true}),
    uploadError: text("upload_error"),
    createdAt: timestamp("created_at", {withTimezone: true}).defaultNow().notNull(),
});

export type AuditEvent = typeof auditEvent.$inferSelect;
export type NewAuditEvent = typeof auditEvent.$inferInsert;
export type AuditSeal = typeof auditSeal.$inferSelect;
export type NotificationLevel = (typeof levelEnum.enumValues)[number];
