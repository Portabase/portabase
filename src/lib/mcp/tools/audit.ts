import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {z} from "zod";
import {apiV1Fetch} from "@/lib/mcp/http-client";
import {err, ok} from "@/lib/mcp/tools/response";
import {AUDIT_OUTCOMES, AUDIT_SEVERITIES} from "@/features/audit/actions/audit-list.schema";

export function registerAuditTools(server: McpServer, apiKey: string) {
    server.tool(
        "list_audit_events",
        "List audit log events, newest first. Instance admins read every event; organization owners and admins pass scope organization with organizationId. Pass nextCursor back as cursor to read older events.",
        {
            scope: z.enum(["instance", "organization"]).optional().describe("instance (default) or organization"),
            organizationId: z.uuid().optional().describe("Required with scope organization"),
            code: z.array(z.number().int()).optional().describe("Event codes, e.g. [4003]"),
            severity: z.array(z.enum(AUDIT_SEVERITIES)).optional(),
            outcome: z.array(z.enum(AUDIT_OUTCOMES)).optional().describe("started is hidden unless asked for"),
            search: z.string().max(200).optional().describe("Text in the actor or target label"),
            from: z.iso.datetime().optional().describe("Earliest instant, inclusive"),
            to: z.iso.datetime().optional().describe("Latest instant, exclusive"),
            limit: z.number().int().min(1).max(1000).optional().describe("Events per page, default 100"),
            cursor: z.string().optional().describe("nextCursor from the previous call"),
        },
        async ({scope, organizationId, code, severity, outcome, search, from, to, limit, cursor}) => {
            const query = new URLSearchParams();
            if (scope) query.set("scope", scope);
            if (organizationId) query.set("scopeOrganizationId", organizationId);
            for (const value of code ?? []) query.append("code", String(value));
            for (const value of severity ?? []) query.append("severity", value);
            for (const value of outcome ?? []) query.append("outcome", value);
            if (search) query.set("search", search);
            if (from) query.set("from", from);
            if (to) query.set("to", to);
            if (limit) query.set("limit", String(limit));
            if (cursor) query.set("cursor", cursor);
            const result = await apiV1Fetch(`/api/v1/audit-events?${query}`, {method: "GET"}, apiKey);
            return result.ok ? ok(result.data) : err(result.error);
        },
    );
}
