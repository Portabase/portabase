import "server-only";
import {and, asc, between, desc, gte, inArray, isNull, lt, not, sql} from "drizzle-orm";
import {db} from "@/db";
import {auditEvent, auditSeal} from "@/db/schema/18_audit-event";
import {recordSystemEvent} from "@/features/audit/system";
import {addDays, dayOf, dayStart, oldestCompleteDay, withAuditLock} from "@/features/audit/tasks/lock";
import {env} from "@/env.mjs";

const BATCH_SIZE = 1000;
const notificationCodes = between(auditEvent.code, 8500, 8599);

async function purgeBoundary(now: Date): Promise<Date | null> {
    const settings = await db.query.setting.findFirst({columns: {auditStorageChannelId: true}});
    const [lastSealed] = await db.select({day: auditSeal.day}).from(auditSeal).orderBy(desc(auditSeal.day)).limit(1);
    if (!lastSealed) return null;
    let boundary = addDays(lastSealed.day, 1);
    if (settings?.auditStorageChannelId) {
        const [firstPending] = await db.select({day: auditSeal.day}).from(auditSeal)
            .where(and(isNull(auditSeal.uploadedAt), gte(auditSeal.day, oldestCompleteDay(now))))
            .orderBy(asc(auditSeal.day)).limit(1);
        if (firstPending && firstPending.day < boundary) boundary = firstPending.day;
    }
    return dayStart(boundary);
}

async function deleteBatches(where: ReturnType<typeof and>): Promise<number> {
    let total = 0;
    for (;;) {
        const deleted = await db.transaction(async (tx) => {
            await tx.execute(sql`set local portabase.audit_purge = 'on'`);
            const ids = tx.select({id: auditEvent.id}).from(auditEvent).where(where).limit(BATCH_SIZE);
            return tx.delete(auditEvent).where(inArray(auditEvent.id, ids)).returning({id: auditEvent.id});
        });
        total += deleted.length;
        if (deleted.length < BATCH_SIZE) return total;
    }
}

export async function purgeExpiredEvents(now: Date): Promise<{security: number; notification: number}> {
    const counts = await withAuditLock("purge", async () => {
        const boundary = await purgeBoundary(now);
        if (!boundary) return {security: 0, notification: 0};
        const cutoff = (days: number) => new Date(Math.min(dayStart(addDays(dayOf(now), -days)).getTime(), boundary.getTime()));
        const security = await deleteBatches(and(not(notificationCodes), lt(auditEvent.occurredAt, cutoff(env.AUDIT_RETENTION_DAYS))));
        const notification = await deleteBatches(and(notificationCodes, lt(auditEvent.occurredAt, cutoff(env.AUDIT_NOTIFICATION_RETENTION_DAYS))));
        return {security, notification};
    });
    if (counts.security + counts.notification > 0) {
        await recordSystemEvent(9804, {data: {count: counts.security + counts.notification, ...counts}});
    }
    return counts;
}
