import {z} from "zod";
import {OpenAPIRegistry} from "@asteasolutions/zod-to-openapi";
import "@/lib/api-v1/openapi/registry";
import {AUDIT_ACTOR_TYPES, AUDIT_OUTCOMES, AUDIT_SEVERITIES, AUDIT_SOURCES} from "@/features/audit/actions/audit-list.schema";

const AuditEventSchema = z
    .object({
        id: z.uuid(),
        occurredAt: z.string().datetime(),
        code: z.number().int().openapi({example: 4003}),
        severity: z.enum(AUDIT_SEVERITIES),
        outcome: z.enum(AUDIT_OUTCOMES),
        attemptId: z.uuid().nullable(),
        actorType: z.enum(AUDIT_ACTOR_TYPES),
        actorId: z.string().nullable(),
        actorLabel: z.string().nullable(),
        organizationId: z.uuid().nullable(),
        organizationName: z.string().nullable(),
        targetType: z.string().nullable(),
        targetId: z.string().nullable(),
        targetLabel: z.string().nullable(),
        source: z.enum(AUDIT_SOURCES),
        ip: z.string().nullable(),
        userAgent: z.string().nullable(),
        data: z.record(z.string(), z.unknown()),
    })
    .openapi("AuditEvent");

const list = (description: string) => z.array(z.string()).optional().openapi({description});

export function registerAuditRoutes(registry: OpenAPIRegistry) {
    registry.register("AuditEvent", AuditEventSchema);

    registry.registerPath({
        method: "get",
        path: "/audit-events",
        tags: ["Audit"],
        summary: "List audit events, newest first",
        description: "Instance admins read every event. Organization owners and admins pass scope=organization and scopeOrganizationId. Repeat a list parameter to pass several values. Follow nextCursor to read older pages.",
        security: [{apiKeyAuth: []}],
        request: {
            query: z.object({
                scope: z.enum(["instance", "organization"]).optional(),
                scopeOrganizationId: z.uuid().optional(),
                code: list("Event codes, e.g. 4003"),
                category: list("Code categories: auth, users, organizations, projects, databases, backups, agents, channels (notification deliveries are 8501/8502), instance"),
                severity: list("critical, warning, info"),
                outcome: list("started, success, failure, denied, interrupted (started is hidden unless asked for)"),
                actorType: list("user, api_key, agent, system, anonymous"),
                source: list("ui, api, mcp, agent, system"),
                organizationId: list("Organization ids (instance scope)"),
                search: z.string().max(200).optional().openapi({description: "Text in the actor or target label"}),
                from: z.string().datetime().optional().openapi({description: "Earliest instant, inclusive (ISO 8601)"}),
                to: z.string().datetime().optional().openapi({description: "Latest instant, exclusive (ISO 8601)"}),
                limit: z.number().int().min(1).max(1000).optional().openapi({description: "Events per page, default 100"}),
                cursor: z.string().optional().openapi({description: "nextCursor from the previous page"}),
            }),
        },
        responses: {
            200: {
                description: "A page of events",
                content: {"application/json": {schema: z.object({data: z.object({events: z.array(AuditEventSchema), nextCursor: z.string().nullable()})})}},
            },
            400: {description: "Invalid filters, limit or cursor", content: {"application/json": {schema: z.object({error: z.string()})}}},
            403: {description: "Not allowed to read this scope", content: {"application/json": {schema: z.object({error: z.string()})}}},
        },
    });
}
