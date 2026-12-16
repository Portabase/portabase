import "server-only";
import {db} from "@/db";
import {env} from "@/env.mjs";

export async function withAuditLock<T>(name: string, work: () => Promise<T>): Promise<T> {
    const connection = await db.$client.connect();
    const lockKey = `portabase.audit.${name}`;
    let unlocked = false;
    try {
        await connection.query("select pg_advisory_lock(hashtext($1))", [lockKey]);
        try {
            return await work();
        } finally {
            await connection.query("select pg_advisory_unlock(hashtext($1))", [lockKey]);
            unlocked = true;
        }
    } finally {
        connection.release(!unlocked);
    }
}

export const DAY_MS = 86_400_000;
export const dayStart = (day: string) => new Date(`${day}T00:00:00Z`);
export const dayOf = (date: Date) => date.toISOString().slice(0, 10);
export const addDays = (day: string, days: number) => dayOf(new Date(dayStart(day).getTime() + days * DAY_MS));

export function oldestCompleteDay(now = new Date()): string {
    return addDays(dayOf(now), -Math.min(env.AUDIT_RETENTION_DAYS, env.AUDIT_NOTIFICATION_RETENTION_DAYS));
}
