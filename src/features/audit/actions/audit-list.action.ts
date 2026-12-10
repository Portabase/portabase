"use server";
import {and, count, eq, or} from "drizzle-orm";
import {z} from "zod";
import {db} from "@/db";
import {organization} from "@/db/schema/03_organization";
import {auditEvent} from "@/db/schema/18_audit-event";
import {userAction} from "@/lib/safe-actions/actions";
import {AuditScopeSchema, FetchAuditEventsSchema} from "@/features/audit/actions/audit-list.schema";
import {assertAuditScope, auditOrder, buildAuditConditions, forViewer, isInstanceAdmin} from "@/features/audit/scope";

export type {AuditEventRow} from "@/features/audit/scope";

export const fetchAuditEventsAction = userAction
    .metadata({audit: false})
    .inputSchema(FetchAuditEventsSchema)
    .action(async ({parsedInput, ctx}) => {
        await assertAuditScope(ctx.user, parsedInput.scope);
        const conditions = buildAuditConditions(parsedInput);
        const {page, pageSize} = parsedInput;
        const [rows, [{total}]] = await Promise.all([
            db.select({event: auditEvent, organizationName: organization.name})
                .from(auditEvent)
                .leftJoin(organization, eq(organization.id, auditEvent.organizationId))
                .where(and(...conditions))
                .orderBy(...auditOrder(parsedInput))
                .limit(pageSize)
                .offset((page - 1) * pageSize),
            db.select({total: count()}).from(auditEvent).where(and(...conditions)),
        ]);
        const instanceAdmin = isInstanceAdmin(ctx.user);
        return {
            data: rows.map((row) => forViewer({...row.event, organizationName: row.organizationName}, instanceAdmin)),
            meta: {total, page, pageSize, totalPages: Math.ceil(total / pageSize)},
        };
    });

export const fetchAuditAttemptAction = userAction
    .metadata({audit: false})
    .inputSchema(z.object({scope: AuditScopeSchema, attemptId: z.uuid()}))
    .action(async ({parsedInput, ctx}) => {
        await assertAuditScope(ctx.user, parsedInput.scope);
        const rows = await db.select().from(auditEvent)
            .where(and(
                or(eq(auditEvent.id, parsedInput.attemptId), eq(auditEvent.attemptId, parsedInput.attemptId)),
                ...buildAuditConditions({scope: parsedInput.scope, outcome: [...(["started", "success", "failure", "denied", "interrupted"] as const)]}),
            ))
            .orderBy(auditEvent.occurredAt);
        const instanceAdmin = isInstanceAdmin(ctx.user);
        return rows.map((row) => forViewer({...row, organizationName: null}, instanceAdmin));
    });
