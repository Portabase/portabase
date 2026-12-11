import "server-only";

import { and, count, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { auditEvent, type AuditEvent, type NotificationLevel } from "@/db/schema/18_audit-event";
import { NOTIFICATION_CODES } from "@/features/audit/catalog";
import { NEWEST_FIRST } from "@/features/audit/scope";
import { db } from "@/db";
import { Json } from "drizzle-zod";

export type NotificationLogWithRelations = {
  id: string;
  title: string;
  level: NotificationLevel;
  success: boolean;
  error: string | null;
  sentAt: Date;
  payload: Json | null;
  content: {
    title: string;
    message: string;
  };
  channel: {
    name: string;
    provider: string;
  } | null;
  policy: {
    event: string | null;
  } | null;
};

type Delivery = {
  event?: string | null;
  provider?: string;
  title?: string;
  message?: string;
  payload?: Json | null;
  policyId?: string | null;
};

export const notificationField = (field: keyof Delivery) => sql<string>`(${auditEvent.data}->'notification'->>${field})`;

export const deliveriesOnly = inArray(auditEvent.code, [...NOTIFICATION_CODES]);

function toNotificationLog(row: AuditEvent): NotificationLogWithRelations {
  const delivery = ((row.data as { notification?: Delivery }).notification ?? {}) as Delivery;
  return {
    id: row.id,
    title: delivery.title ?? "",
    level: row.severity,
    success: row.code === 8501,
    error: ((row.data as { error?: string | null }).error) ?? null,
    sentAt: row.occurredAt,
    payload: delivery.payload ?? null,
    content: { title: delivery.title ?? "", message: delivery.message ?? "" },
    channel: { name: row.targetLabel ?? "", provider: delivery.provider ?? "" },
    policy: { event: delivery.event ?? null },
  };
}

export async function getNotificationHistory(filters?: {
  channelId?: string;
  policyId?: string;
  organizationId?: string;
  organizationIds?: string[];
  level?: NotificationLevel;
  success?: boolean;
  from?: Date;
  to?: Date;
  limit?: number;
  offset?: number;
  conditions?: SQL[];
}): Promise<NotificationLogWithRelations[]> {
  const where: (SQL | undefined)[] = [deliveriesOnly];
  if (filters?.channelId) where.push(eq(auditEvent.targetId, filters.channelId));
  if (filters?.policyId) where.push(eq(notificationField("policyId"), filters.policyId));
  if (filters?.organizationId) where.push(eq(auditEvent.organizationId, filters.organizationId));
  if (filters?.organizationIds) where.push(inArray(auditEvent.organizationId, filters.organizationIds));
  if (filters?.level) where.push(eq(auditEvent.severity, filters.level));
  if (typeof filters?.success === "boolean") where.push(eq(auditEvent.code, filters.success ? 8501 : 8502));
  if (filters?.from) where.push(gte(auditEvent.occurredAt, filters.from));
  if (filters?.to) where.push(lte(auditEvent.occurredAt, filters.to));
  if (filters?.conditions) where.push(...filters.conditions);

  const rows = await db
    .select()
    .from(auditEvent)
    .where(and(...where))
    .orderBy(...NEWEST_FIRST)
    .limit(filters?.limit || 100)
    .offset(filters?.offset ?? 0);

  return rows.map(toNotificationLog);
}

export async function countNotificationHistory(conditions: SQL[]): Promise<number> {
  const [result] = await db
    .select({ count: count() })
    .from(auditEvent)
    .where(and(deliveriesOnly, ...conditions));
  return result?.count ?? 0;
}
