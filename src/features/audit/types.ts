import type {AuditSeverity} from "@/features/audit/catalog";

export type AuditTargetType =
    | "user"
    | "organization"
    | "member"
    | "invitation"
    | "project"
    | "database"
    | "agent"
    | "notification_channel"
    | "storage_channel"
    | "alert_policy"
    | "storage_policy"
    | "retention_policy"
    | "backup"
    | "backup_storage"
    | "restoration"
    | "api_key"
    | "settings"
    | "audit";

export type AuditActorType = "user" | "api_key" | "agent" | "system" | "anonymous";
export type AuditSource = "ui" | "api" | "mcp" | "agent" | "system";
export type AuditOutcome = "started" | "success" | "failure" | "denied" | "interrupted";

export type AuditActor = {
    type: AuditActorType;
    id?: string | null;
    label?: string | null;
    snapshot?: Record<string, unknown>;
};

export type AuditContext = {
    source: AuditSource;
    ip?: string | null;
    userAgent?: string | null;
};

export type AuditTarget = {
    type: AuditTargetType;
    id: string;
    label?: string | null;
};

export type AuditInput = {
    code: number;
    outcome: AuditOutcome;
    actor: AuditActor;
    context: AuditContext;
    attemptId?: string | null;
    organizationId?: string | null;
    target?: AuditTarget | null;
    data?: Record<string, unknown>;
    severity?: AuditSeverity;
};

export type AuditChanges = Record<string, [unknown, unknown] | "changed">;

export function diffSnapshots(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    sensitive: string[] = [],
): AuditChanges {
    const changes: AuditChanges = {};
    for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const previous = before[field] ?? null;
        const next = after[field] ?? null;
        if (JSON.stringify(previous) === JSON.stringify(next)) continue;
        changes[field] = sensitive.includes(field) ? "changed" : [previous, next];
    }
    return changes;
}

export function requestContext(headers: Headers, source: AuditSource): AuditContext {
    const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    return {
        source,
        ip: forwarded || headers.get("x-real-ip") || null,
        userAgent: headers.get("user-agent"),
    };
}
