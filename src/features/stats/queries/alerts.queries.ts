import "server-only";

import { db } from "@/db";
import { and, count, gte, inArray } from "drizzle-orm";
import { auditEvent } from "@/db/schema/18_audit-event";
import { deliveriesOnly, notificationField } from "@/db/services/notification-log";
import {
  type DashboardScope,
  isEmptyScope,
} from "@/features/stats/queries/scope.queries";
import { EventKind } from "@/features/notifications/types";

const CRITICAL_EVENTS: EventKind[] = [
  "error_backup",
  "error_restore",
  "error_health_agent",
  "error_health_database",
];

export async function getCriticalAlerts24h(
  scope: DashboardScope,
): Promise<{ total: number }> {
  if (isEmptyScope(scope)) return { total: 0 };

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [result] = await db
    .select({ total: count() })
    .from(auditEvent)
    .where(
      and(
        deliveriesOnly,
        gte(auditEvent.occurredAt, since),
        inArray(notificationField("event"), CRITICAL_EVENTS),
        scope ? inArray(auditEvent.organizationId, scope) : undefined,
      )
    );
  return { total: result.total };
}

export async function getTotalNotifications24h(
  scope: DashboardScope,
): Promise<{ total: number }> {
  if (isEmptyScope(scope)) return { total: 0 };

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [result] = await db
    .select({ total: count() })
    .from(auditEvent)
    .where(
      and(
        deliveriesOnly,
        gte(auditEvent.occurredAt, since),
        scope ? inArray(auditEvent.organizationId, scope) : undefined,
      )
    );
  return { total: result.total };
}
