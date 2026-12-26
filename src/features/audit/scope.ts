import "server-only";
import {and, between, desc, eq, gte, ilike, lt, ne, not, or, sql, type SQL} from "drizzle-orm";
import {db} from "@/db";
import {member} from "@/db/schema/04_member";
import {auditEvent, type AuditEvent} from "@/db/schema/18_audit-event";
import type {User} from "@/db/schema/02_user";
import {AUDIT_CATEGORY_RANGES} from "@/features/audit/catalog";
import type {AuditFilters, AuditScope} from "@/features/audit/actions/audit-list.schema";
import {computeSystemPermissions} from "@/lib/acl/system-acl";
import {ForbiddenError} from "@/lib/safe-actions/actions";
import {filterCondition} from "@/db/utils";

export function isInstanceAdmin(user: User): boolean {
    const {isSuperAdmin, isAdmin} = computeSystemPermissions(user);
    return isSuperAdmin || isAdmin;
}

export async function assertAuditScope(user: User, scope: AuditScope): Promise<void> {
    if (isInstanceAdmin(user)) return;
    if (scope.kind === "instance") throw new ForbiddenError();
    const membership = await db.query.member.findFirst({
        columns: {role: true},
        where: and(eq(member.userId, user.id), eq(member.organizationId, scope.organizationId)),
    });
    if (membership?.role !== "owner" && membership?.role !== "admin") throw new ForbiddenError();
}

// Must match idx_audit_event_occurred (DESC NULLS LAST): a plain DESC cannot use it and sorts the whole table.
export const NEWEST_FIRST = [sql`${auditEvent.occurredAt} desc nulls last`, sql`${auditEvent.id} desc nulls last`];

export const auditOrder = (filters: {search?: string}) =>
    (filters.search?.trim() ? [desc(auditEvent.occurredAt), desc(auditEvent.id)] : NEWEST_FIRST);

export function buildAuditConditions(input: AuditFilters): SQL[] {
    const conditions: (SQL | undefined)[] = [];
    if (input.scope.kind === "organization") conditions.push(eq(auditEvent.organizationId, input.scope.organizationId));
    else conditions.push(filterCondition(auditEvent.organizationId, input.organizationId, input.organizationIdOperator));
    if (input.from) conditions.push(gte(auditEvent.occurredAt, new Date(input.from)));
    if (input.to) conditions.push(lt(auditEvent.occurredAt, new Date(input.to)));
    if (input.category?.length) {
        const inCategories = or(...input.category.map((category) => between(auditEvent.code, ...AUDIT_CATEGORY_RANGES[category]))) as SQL;
        conditions.push(input.categoryOperator === "is_not" ? not(inCategories) : inCategories);
    }
    conditions.push(filterCondition(auditEvent.code, input.code, input.codeOperator));
    conditions.push(filterCondition(auditEvent.severity, input.severity, input.severityOperator));
    conditions.push(input.outcome?.length
        ? filterCondition(auditEvent.outcome, input.outcome, input.outcomeOperator)
        : ne(auditEvent.outcome, "started"));
    conditions.push(filterCondition(auditEvent.actorType, input.actorType, input.actorTypeOperator));
    conditions.push(filterCondition(auditEvent.source, input.source, input.sourceOperator));
    const search = input.search?.trim();
    if (search) {
        const pattern = `%${search.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
        conditions.push(or(ilike(auditEvent.actorLabel, pattern), ilike(auditEvent.targetLabel, pattern)));
    }
    return conditions.filter((condition): condition is SQL => condition !== undefined);
}

const withoutProviderAnswer = (error: string) => error.replace(/^([\w ]{1,30}error:? \d{3})[\s\S]*$/, "$1");

export type AuditEventRow = AuditEvent & {organizationName: string | null};

export function forViewer(row: AuditEventRow, instanceAdmin: boolean): AuditEventRow {
    const notification = (row.data as {notification?: Record<string, unknown>}).notification;
    if (instanceAdmin || typeof notification !== "object" || notification === null) return row;
    const {providerResponse: _hidden, ...visible} = notification;
    const {error} = row.data as {error?: unknown};
    return {...row, data: {...row.data, notification: visible, ...(typeof error === "string" && {error: withoutProviderAnswer(error)})}};
}
