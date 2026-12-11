import {getIPFromHeader} from "@better-auth/core/utils/ip";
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
    | "account"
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

const VOLATILE_COLUMNS = new Set(["updatedAt", "lastContact", "healthErrorCount", "lastRefillAt", "remaining", "requestCount", "lastRequest"]);

export function diffSnapshots(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    sensitive: string[] = [],
): AuditChanges {
    const changes: AuditChanges = {};
    for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const previous = before[field] === "" ? null : before[field] ?? null;
        const next = after[field] === "" ? null : after[field] ?? null;
        if (VOLATILE_COLUMNS.has(field) || JSON.stringify(previous) === JSON.stringify(next)) continue;
        changes[field] = sensitive.includes(field) ? "changed" : [previous, next];
    }
    return changes;
}

export function trustedProxies(value = process.env.TRUSTED_PROXIES): string[] {
    return (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
}

export function requestContext(headers: Headers, source: AuditSource, proxies = trustedProxies()): AuditContext {
    const forwardedFor = headers.get("x-forwarded-for") ?? "";
    const connectionAddress = forwardedFor.split(",").map((hop) => hop.trim()).filter(Boolean).at(-1);
    const readable = proxies.length > 0 ? forwardedFor : connectionAddress;
    return {
        source,
        ip: readable ? getIPFromHeader(readable, {trustedProxies: proxies, ipv6Subnet: 128}) : null,
        userAgent: headers.get("user-agent"),
    };
}

export function readSafely<T>(read: () => T): T | undefined {
    try {
        return read();
    } catch {
        return undefined;
    }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
    return typeof value === "string" && UUID_PATTERN.test(value);
}

export function sanitizeForStorage<T>(value: T): T {
    if (typeof value === "string") return value.replaceAll("\u0000", "") as T;
    if (Array.isArray(value)) return value.map((item) => sanitizeForStorage(item)) as T;
    if (value && typeof value === "object" && !(value instanceof Date)) {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeForStorage(item)])) as T;
    }
    return value;
}
