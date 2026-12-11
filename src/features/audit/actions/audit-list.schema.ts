import {z} from "zod";
import {AUDIT_CATEGORY_RANGES, type AuditCategory} from "@/features/audit/catalog";

const operator = z.enum(["is", "is_not"]).optional();

export const AuditScopeSchema = z.discriminatedUnion("kind", [
    z.object({kind: z.literal("instance")}),
    z.object({kind: z.literal("organization"), organizationId: z.uuid()}),
]);
export type AuditScope = z.infer<typeof AuditScopeSchema>;

export const AUDIT_OUTCOMES = ["started", "success", "failure", "denied", "interrupted"] as const;
export const AUDIT_ACTOR_TYPES = ["user", "api_key", "agent", "system", "anonymous"] as const;
export const AUDIT_SOURCES = ["ui", "api", "mcp", "agent", "system"] as const;
export const AUDIT_SEVERITIES = ["critical", "warning", "info"] as const;
const categories = Object.keys(AUDIT_CATEGORY_RANGES) as [AuditCategory, ...AuditCategory[]];

export const AuditFiltersSchema = z.object({
    scope: AuditScopeSchema,
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    category: z.array(z.enum(categories)).optional(),
    categoryOperator: operator,
    code: z.array(z.coerce.number().int()).optional(),
    codeOperator: operator,
    severity: z.array(z.enum(AUDIT_SEVERITIES)).optional(),
    severityOperator: operator,
    outcome: z.array(z.enum(AUDIT_OUTCOMES)).optional(),
    outcomeOperator: operator,
    actorType: z.array(z.enum(AUDIT_ACTOR_TYPES)).optional(),
    actorTypeOperator: operator,
    source: z.array(z.enum(AUDIT_SOURCES)).optional(),
    sourceOperator: operator,
    organizationId: z.array(z.uuid()).optional(),
    organizationIdOperator: operator,
    search: z.string().max(200).optional(),
});
export type AuditFilters = z.infer<typeof AuditFiltersSchema>;

const LIST_KEYS = new Set(["category", "code", "severity", "outcome", "actorType", "source", "organizationId"]);

export function parseAuditQuery(params: URLSearchParams, ownKeys: string[] = []) {
    const raw: Record<string, unknown> = {
        scope: params.get("scope") === "organization" ? {kind: "organization", organizationId: params.get("scopeOrganizationId")} : {kind: "instance"},
    };
    for (const [key, value] of params) {
        if (key === "scope" || key === "scopeOrganizationId" || ownKeys.includes(key)) continue;
        raw[key] = LIST_KEYS.has(key) ? params.getAll(key) : value || undefined;
    }
    return AuditFiltersSchema.safeParse(raw);
}

export const FetchAuditEventsSchema = AuditFiltersSchema.extend({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
    sorting: z.any().optional(),
});
export type FetchAuditEventsSchema = z.infer<typeof FetchAuditEventsSchema>;
