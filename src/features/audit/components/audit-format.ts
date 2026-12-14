import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {EVENT_KIND_OPTIONS} from "@/features/database/schemas/channels-policy.schema";
import {renderAuditTemplate} from "@/features/audit/template";

type SummaryRow = {code: number; outcome?: string; actorType: string; actorLabel: string | null; targetLabel: string | null; data: unknown};

const OUTCOME_PREFIX: Record<string, string> = {started: "Started", failure: "Failed", denied: "Refused", interrupted: "Interrupted"};

const MAX_CHANGES_IN_SUMMARY = 3;

const showValue = (value: unknown) => (value === null || value === undefined || value === "" ? "none" : typeof value === "object" ? JSON.stringify(value) : String(value));

export function describeChanges(changes: Record<string, [unknown, unknown] | "changed"> | undefined): string | null {
    const all = changes ?? {};
    const entries = Object.entries(all).filter(([field]) => !(field.endsWith("Id") && field.slice(0, -2) in all));
    if (entries.length === 0) return null;
    const shown = entries.slice(0, MAX_CHANGES_IN_SUMMARY)
        .map(([field, change]) => (change === "changed" ? `${field} changed` : `${field}: ${showValue(change[0])} → ${showValue(change[1])}`));
    const more = entries.length - shown.length;
    return [...shown, ...(more > 0 ? [`+${more} more`] : [])].join(", ");
}

const MAX_INPUT_TEXT = 60;

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function describeInput(input: Record<string, unknown> | undefined): string | null {
    const values = Object.values(input ?? {});
    const flat = values.length === 1 && isPlainObject(values[0]) ? values[0] : input;
    const entries = Object.entries(flat ?? {}).filter(([, value]) => value !== null && value !== undefined && value !== "");
    if (entries.length === 0) return null;
    const shown = entries.slice(0, MAX_CHANGES_IN_SUMMARY).map(([field, value]) => {
        if (Array.isArray(value)) return `${field}: ${value.length} item${value.length === 1 ? "" : "s"}`;
        const text = showValue(value);
        return `${field}: ${text.length > MAX_INPUT_TEXT ? `${text.slice(0, MAX_INPUT_TEXT)}…` : text}`;
    });
    const more = entries.length - shown.length;
    return [...shown, ...(more > 0 ? [`+${more} more`] : [])].join(", ");
}

export function timeUntil(now: Date, next: Date): string {
    const minutes = Math.round((next.getTime() - now.getTime()) / 60_000);
    if (minutes < 1) return "in less than a minute";
    if (minutes < 60) return `in ${minutes} min`;
    const hours = Math.round(minutes / 60);
    if (hours < 48) return `in ${hours} h`;
    return `in ${Math.round(hours / 24)} days`;
}

export function humanizeKey(key: string): string {
    const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase().replace(/\bid\b/g, "ID");
    return words.charAt(0).toUpperCase() + words.slice(1);
}

export function notificationEventLabel(event: string | null | undefined): string {
    if (!event) return "none";
    return EVENT_KIND_OPTIONS.find((option) => option.value === event)?.label ?? humanizeKey(event);
}

export function auditSummary(row: SummaryRow): string {
    const entry = AUDIT_CATALOG[row.code];
    const data = row.data as {count?: number; changes?: Record<string, [unknown, unknown] | "changed">; input?: Record<string, unknown>; notification?: {event?: string | null; title?: string}; error?: string; unchanged?: boolean; repeated?: number} | null;
    const withoutTarget = !row.targetLabel && entry?.template.includes("{target}")
        ? entry.templateWithoutTarget ?? `${entry.title} by {actor}`
        : undefined;
    const template = (row.targetLabel && row.targetLabel === row.actorLabel ? entry?.templateSelf : undefined) ?? withoutTarget ?? entry?.template;
    const sentence = renderAuditTemplate(template ?? `Event ${row.code}`, {actor: row.actorLabel ?? row.actorType, target: row.targetLabel, count: data?.count ?? null});
    const input = Object.fromEntries(Object.entries(data?.input ?? {}).filter(([, value]) => value !== row.actorLabel && value !== row.targetLabel));
    const delivery = typeof data?.notification === "object" && data.notification !== null ? {event: notificationEventLabel(data.notification.event), title: data.notification.title, error: data.error} : undefined;
    const details = describeChanges(data?.changes) ?? describeInput(input) ?? describeInput(delivery) ?? (data?.unchanged ? "no change" : null);
    const summary = details ? `${sentence} (${details})` : sentence;
    const repeats = data?.repeated ? `${data.repeated} similar attempt${data.repeated === 1 ? "" : "s"}: ` : "";
    const prefix = row.outcome && (row.outcome === "started" || !entry?.statesOutcome) ? OUTCOME_PREFIX[row.outcome] : undefined;
    return `${repeats}${prefix ? `${prefix}: ` : ""}${summary}`;
}

export const SEVERITY_CLASS: Record<string, string> = {
    critical: "border-red-500/40 text-red-600 dark:text-red-400",
    warning: "border-amber-500/40 text-amber-600 dark:text-amber-400",
    info: "text-muted-foreground",
};

export const OUTCOME_CLASS: Record<string, string> = {
    success: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
    failure: "border-red-500/40 text-red-600 dark:text-red-400",
    denied: "border-amber-500/40 text-amber-600 dark:text-amber-400",
    interrupted: "border-amber-500/40 text-amber-600 dark:text-amber-400",
    started: "text-muted-foreground",
};

export function csvCell(value: unknown): string {
    if (value === null || value === undefined) return "";
    const raw = value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value);
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function exportUrl(format: "csv" | "jsonl", scope: {kind: "instance"} | {kind: "organization"; organizationId: string}, params: Record<string, unknown>): string {
    const query = new URLSearchParams({format, scope: scope.kind});
    if (scope.kind === "organization") query.set("scopeOrganizationId", scope.organizationId);
    for (const [key, value] of Object.entries(params)) {
        if (Array.isArray(value)) for (const item of value) query.append(key, String(item));
        else if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
    }
    return `/api/audit/export?${query.toString()}`;
}
