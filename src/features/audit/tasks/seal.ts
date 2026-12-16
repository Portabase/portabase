import "server-only";
import {createHash} from "node:crypto";
import {and, asc, desc, eq, gte, inArray, lt, min, sql} from "drizzle-orm";
import {db} from "@/db";
import {auditEvent, auditSeal} from "@/db/schema/18_audit-event";
import {canonicalLine, chainHash, GENESIS_CHAIN} from "@/features/audit/seal-format";
import {recordSystemEvent} from "@/features/audit/system";
import {addDays, dayOf, dayStart, withAuditLock} from "@/features/audit/tasks/lock";

const DAY_BATCH_SIZE = 5000;

type DayCursor = {occurredAt: string; id: string} | null;

const dayBatch = (day: string, cursor: DayCursor) => db.select({event: auditEvent, occurredAtText: sql<string>`${auditEvent.occurredAt}::text`}).from(auditEvent)
    .where(and(
        gte(auditEvent.occurredAt, dayStart(day)),
        lt(auditEvent.occurredAt, dayStart(addDays(day, 1))),
        cursor ? sql`(${auditEvent.occurredAt}, ${auditEvent.id}) > (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)` : undefined,
    ))
    .orderBy(sql`${auditEvent.occurredAt} asc nulls first`, sql`${auditEvent.id} asc nulls first`)
    .limit(DAY_BATCH_SIZE);

async function* dayChunks(day: string): AsyncGenerator<{chunk: Buffer; rows: number}> {
    let cursor: DayCursor = null;
    for (;;) {
        const rows = await dayBatch(day, cursor);
        if (rows.length === 0) return;
        yield {chunk: Buffer.from(rows.map(({event}) => canonicalLine({...event, occurredAt: event.occurredAt.toISOString()})).join("")), rows: rows.length};
        if (rows.length < DAY_BATCH_SIZE) return;
        const last = rows[rows.length - 1];
        cursor = {occurredAt: last.occurredAtText, id: last.event.id};
    }
}

export async function hashDayFile(day: string, sink?: (chunk: Buffer) => Promise<void>): Promise<{rowCount: number; fileSha: string}> {
    const hash = createHash("sha256");
    let rowCount = 0;
    for await (const {chunk, rows} of dayChunks(day)) {
        hash.update(chunk);
        rowCount += rows;
        await sink?.(chunk);
    }
    return {rowCount, fileSha: hash.digest("hex")};
}

async function firstDayToSeal(): Promise<string | null> {
    const [last] = await db.select({day: auditSeal.day}).from(auditSeal).orderBy(desc(auditSeal.day)).limit(1);
    if (last) return addDays(last.day, 1);
    const [first] = await db.select({occurredAt: min(auditEvent.occurredAt)}).from(auditEvent);
    return first?.occurredAt ? dayOf(first.occurredAt) : null;
}

export async function sealPendingDays(now: Date): Promise<string[]> {
    const sealed = await withAuditLock("seal", async () => {
        const days: string[] = [];
        const lastDay = addDays(dayOf(now), -1);
        let day = await firstDayToSeal();
        if (!day) return days;
        const [previous] = await db.select({chain: auditSeal.chainSha256}).from(auditSeal).where(eq(auditSeal.day, addDays(day, -1)));
        let prevChain = previous?.chain ?? GENESIS_CHAIN;
        for (; day <= lastDay; day = addDays(day, 1)) {
            const {rowCount, fileSha} = await hashDayFile(day);
            const chain = chainHash(prevChain, day, fileSha);
            await db.insert(auditSeal)
                .values({day, rowCount, fileSha256: fileSha, prevChainSha256: prevChain, chainSha256: chain})
                .onConflictDoNothing();
            days.push(day);
            prevChain = chain;
        }
        return days;
    });
    for (const day of sealed) {
        await recordSystemEvent(9801, {target: {type: "audit", id: day}});
    }
    return sealed;
}

export async function verifySeals(days: string[]): Promise<{day: string; ok: boolean}[]> {
    if (days.length === 0) return [];
    const seals = await db.select().from(auditSeal).where(inArray(auditSeal.day, days)).orderBy(asc(auditSeal.day));
    const results: {day: string; ok: boolean}[] = [];
    for (const seal of seals) {
        const {fileSha} = await hashDayFile(seal.day);
        const ok = fileSha === seal.fileSha256;
        results.push({day: seal.day, ok});
        if (!ok) await recordSystemEvent(9803, {outcome: "failure", target: {type: "audit", id: seal.day}, data: {expected: seal.fileSha256, actual: fileSha}});
    }
    return results;
}

export async function recentSealedDays(count: number): Promise<string[]> {
    const rows = await db.select({day: auditSeal.day}).from(auditSeal).orderBy(desc(auditSeal.day)).limit(count);
    return rows.map((row) => row.day).reverse();
}
