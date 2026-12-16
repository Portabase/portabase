import "server-only";
import {and, eq, gte, lt, notExists, sql} from "drizzle-orm";
import {alias} from "drizzle-orm/pg-core";
import {db} from "@/db";
import {auditEvent} from "@/db/schema/18_audit-event";
import {recordAudit} from "@/features/audit/record";
import type {AuditTargetType} from "@/features/audit/types";
import {withAuditLock} from "@/features/audit/tasks/lock";

const HOUR_MS = 3_600_000;

export function sweepInterruptedAttempts(now: Date): Promise<number> {
    return withAuditLock("sweep", async () => {
        const result = alias(auditEvent, "result");
        const stale = await db.select().from(auditEvent).where(and(
            eq(auditEvent.outcome, "started"),
            gte(auditEvent.occurredAt, new Date(now.getTime() - 25 * HOUR_MS)),
            lt(auditEvent.occurredAt, new Date(now.getTime() - HOUR_MS)),
            notExists(db.select({one: sql`1`}).from(result).where(eq(result.attemptId, auditEvent.id))),
        ));
        for (const attempt of stale) {
            const copiedFromAttempt = {
                actor: {type: attempt.actorType, id: attempt.actorId, label: attempt.actorLabel},
                context: {source: attempt.source, ip: attempt.ip, userAgent: attempt.userAgent},
                organizationId: attempt.organizationId,
                target: attempt.targetType && attempt.targetId ? {type: attempt.targetType as AuditTargetType, id: attempt.targetId, label: attempt.targetLabel} : null,
            };
            await recordAudit({...copiedFromAttempt, code: attempt.code, outcome: "interrupted", attemptId: attempt.id, data: {error: "No result recorded within one hour"}});
            await recordAudit({...copiedFromAttempt, code: 9806, outcome: "success", data: {attemptId: attempt.id, code: attempt.code}});
        }
        return stale.length;
    });
}
