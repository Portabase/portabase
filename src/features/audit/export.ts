import "server-only";
import {and, eq, sql, type SQL} from "drizzle-orm";
import {db} from "@/db";
import {organization} from "@/db/schema/03_organization";
import {auditEvent} from "@/db/schema/18_audit-event";
import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {auditSummary, csvCell} from "@/features/audit/components/audit-format";
import {type AuditEventRow, forViewer} from "@/features/audit/scope";
import {isUuid} from "@/features/audit/types";

export type ExportFormat = "csv" | "jsonl";

const PAGE_SIZE = 1000;

export const CSV_COLUMNS = ["id", "occurredAt", "code", "key", "severity", "outcome", "attemptId", "actorType", "actorId", "actorLabel", "organizationId", "organizationName", "targetType", "targetId", "targetLabel", "source", "ip", "userAgent", "summary", "data"] as const;

function csvLine(row: AuditEventRow): string {
    const values: Record<(typeof CSV_COLUMNS)[number], unknown> = {
        ...row,
        key: AUDIT_CATALOG[row.code]?.key ?? null,
        summary: auditSummary(row),
    };
    return `${CSV_COLUMNS.map((column) => csvCell(values[column])).join(",")}\n`;
}

export type ExportHooks = {
    onDone: (count: number) => Promise<void>;
    onAbort?: (count: number) => Promise<void>;
};

export type AuditCursor = {occurredAt: string; id: string};

export async function auditPage(conditions: SQL[], order: SQL[], cursor: AuditCursor | null, limit: number, instanceAdmin: boolean): Promise<{rows: AuditEventRow[]; next: AuditCursor | null}> {
    const page = await db.select({event: auditEvent, organizationName: organization.name, occurredAtText: sql<string>`${auditEvent.occurredAt}::text`})
        .from(auditEvent)
        .leftJoin(organization, eq(organization.id, auditEvent.organizationId))
        .where(and(...conditions, cursor ? sql`(${auditEvent.occurredAt}, ${auditEvent.id}) < (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)` : undefined))
        .orderBy(...order)
        .limit(limit);
    const last = page.at(-1);
    return {
        rows: page.map((item) => forViewer({...item.event, organizationName: item.organizationName}, instanceAdmin)),
        next: page.length === limit && last ? {occurredAt: last.occurredAtText, id: last.event.id} : null,
    };
}

export function encodeCursor(cursor: AuditCursor): string {
    return Buffer.from(`${cursor.occurredAt}|${cursor.id}`).toString("base64url");
}

export function decodeCursor(value: string): AuditCursor | null {
    const [occurredAt, id] = Buffer.from(value, "base64url").toString().split("|");
    return id && isUuid(id) && !Number.isNaN(Date.parse(occurredAt)) ? {occurredAt, id} : null;
}

export function exportStream(conditions: SQL[], order: SQL[], format: ExportFormat, instanceAdmin: boolean, hooks: ExportHooks): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let cursor: AuditCursor | null = null;
    let finished = false;
    let count = 0;
    let headerSent = format !== "csv";
    return new ReadableStream({
        async pull(controller) {
            if (!headerSent) {
                headerSent = true;
                controller.enqueue(encoder.encode(`${CSV_COLUMNS.join(",")}\n`));
                return;
            }
            if (finished) {
                await hooks.onDone(count);
                controller.close();
                return;
            }
            const {rows, next} = await auditPage(conditions, order, cursor, PAGE_SIZE, instanceAdmin);
            if (rows.length > 0) controller.enqueue(encoder.encode(rows.map((row) => (format === "csv" ? csvLine(row) : `${JSON.stringify(row)}\n`)).join("")));
            count += rows.length;
            cursor = next;
            finished = next === null;
        },
        async cancel() {
            await hooks.onAbort?.(count);
        },
    });
}
