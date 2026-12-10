import "server-only";
import {and, eq, sql, type SQL} from "drizzle-orm";
import {db} from "@/db";
import {organization} from "@/db/schema/03_organization";
import {auditEvent} from "@/db/schema/18_audit-event";
import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {auditSummary, csvCell} from "@/features/audit/components/audit-format";
import {type AuditEventRow, forViewer} from "@/features/audit/scope";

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

export function exportStream(conditions: SQL[], order: SQL[], format: ExportFormat, instanceAdmin: boolean, hooks: ExportHooks): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let cursor: {occurredAt: string; id: string} | null = null;
    let count = 0;
    let headerSent = format !== "csv";
    return new ReadableStream({
        async pull(controller) {
            if (!headerSent) {
                headerSent = true;
                controller.enqueue(encoder.encode(`${CSV_COLUMNS.join(",")}\n`));
                return;
            }
            const page = await db.select({event: auditEvent, organizationName: organization.name, occurredAtText: sql<string>`${auditEvent.occurredAt}::text`})
                .from(auditEvent)
                .leftJoin(organization, eq(organization.id, auditEvent.organizationId))
                .where(and(...conditions, cursor ? sql`(${auditEvent.occurredAt}, ${auditEvent.id}) < (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)` : undefined))
                .orderBy(...order)
                .limit(PAGE_SIZE);
            if (page.length === 0) {
                await hooks.onDone(count);
                controller.close();
                return;
            }
            const rows = page.map((item) => forViewer({...item.event, organizationName: item.organizationName}, instanceAdmin));
            controller.enqueue(encoder.encode(rows.map((row) => (format === "csv" ? csvLine(row) : `${JSON.stringify(row)}\n`)).join("")));
            count += rows.length;
            const last = page[page.length - 1];
            cursor = {occurredAt: last.occurredAtText, id: last.event.id};
        },
        async cancel() {
            await hooks.onAbort?.(count);
        },
    });
}
