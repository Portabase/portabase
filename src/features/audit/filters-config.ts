import type {GenericFilterConfig} from "@/components/common/filters/types";
import {AUDIT_CATALOG, AUDIT_CATEGORY_RANGES, type AuditCategory} from "@/features/audit/catalog";
import {AUDIT_ACTOR_TYPES, AUDIT_OUTCOMES, AUDIT_SEVERITIES, AUDIT_SOURCES} from "@/features/audit/actions/audit-list.schema";

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
    auth: "Authentication",
    users: "Users",
    organizations: "Organizations",
    projects: "Projects",
    databases: "Databases",
    backups: "Backups & restores",
    agents: "Agents & keys",
    channels: "Channels & notifications",
    instance: "Instance & audit",
};

export const ACTOR_LABELS: Record<(typeof AUDIT_ACTOR_TYPES)[number], string> = {
    user: "User",
    api_key: "API key",
    agent: "Agent",
    system: "System",
    anonymous: "Anonymous",
};

export const SOURCE_LABELS: Record<(typeof AUDIT_SOURCES)[number], string> = {
    ui: "Dashboard",
    api: "API",
    mcp: "MCP",
    agent: "Agent",
    system: "System",
};

const capitalized = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function auditFiltersConfig(organizations?: {id: string; name: string}[]): GenericFilterConfig[] {
    return [
        {type: "category", label: "Category", options: (Object.keys(AUDIT_CATEGORY_RANGES) as AuditCategory[]).map((value) => ({value, label: CATEGORY_LABELS[value]}))},
        {type: "code", label: "Event", options: Object.entries(AUDIT_CATALOG).map(([code, entry]) => ({value: code, label: `${code} · ${entry.title}`}))},
        {type: "severity", label: "Severity", options: AUDIT_SEVERITIES.map((value) => ({value, label: capitalized(value)}))},
        {type: "outcome", label: "Outcome", options: AUDIT_OUTCOMES.map((value) => ({value, label: capitalized(value)}))},
        {type: "actorType", label: "Actor", options: AUDIT_ACTOR_TYPES.map((value) => ({value, label: ACTOR_LABELS[value]}))},
        {type: "source", label: "Source", options: AUDIT_SOURCES.map((value) => ({value, label: SOURCE_LABELS[value]}))},
        ...(organizations ? [{type: "organizationId", label: "Organization", options: organizations.map((organization) => ({value: organization.id, label: organization.name}))}] : []),
    ];
}
