import "server-only";
import type {AuditEvent} from "@/db/schema/18_audit-event";
import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {auditSummary} from "@/features/audit/components/audit-format";
import {logger} from "@/lib/logger";

const log = logger.child({module: "audit/otel"});

const BATCH_SIZE = 100;
const FLUSH_INTERVAL_MS = 1_000;
const MAX_QUEUED = 10_000;
const SEVERITY_NUMBER: Record<string, number> = {info: 9, warning: 13, critical: 17};

type OtlpValue = {stringValue: string} | {intValue: string};
type OtlpAttribute = {key: string; value: OtlpValue};

export type OtlpSettings = {endpoint: string; headers: Record<string, string>; serviceName: string; serviceVersion: string | null};

function parseHeaders(value: string | undefined): Record<string, string> {
    const headers: Record<string, string> = {};
    for (const pair of (value ?? "").split(",")) {
        const separator = pair.indexOf("=");
        if (separator > 0) headers[decodeURIComponent(pair.slice(0, separator).trim())] = decodeURIComponent(pair.slice(separator + 1).trim());
    }
    return headers;
}

export function otlpSettings(environment: Record<string, string | undefined> = process.env): OtlpSettings | null {
    const logsEndpoint = environment.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT;
    const baseEndpoint = environment.OTEL_EXPORTER_OTLP_ENDPOINT;
    const endpoint = logsEndpoint || (baseEndpoint ? `${baseEndpoint.replace(/\/+$/, "")}/v1/logs` : null);
    if (!endpoint) return null;
    return {
        endpoint,
        headers: {...parseHeaders(environment.OTEL_EXPORTER_OTLP_HEADERS), ...parseHeaders(environment.OTEL_EXPORTER_OTLP_LOGS_HEADERS)},
        serviceName: environment.OTEL_SERVICE_NAME || "portabase-dashboard",
        serviceVersion: environment.NEXT_PUBLIC_PROJECT_VERSION ?? null,
    };
}

function attribute(key: string, value: unknown): OtlpAttribute[] {
    if (value === null || value === undefined || value === "") return [];
    return [{key, value: typeof value === "number" ? {intValue: String(value)} : {stringValue: String(value)}}];
}

export function toLogRecord(event: AuditEvent) {
    const nanoseconds = `${event.occurredAt.getTime()}000000`;
    return {
        timeUnixNano: nanoseconds,
        observedTimeUnixNano: nanoseconds,
        severityNumber: SEVERITY_NUMBER[event.severity] ?? 9,
        severityText: event.severity,
        body: {stringValue: auditSummary(event)},
        attributes: [
            ...attribute("event.name", AUDIT_CATALOG[event.code]?.key ?? `audit.${event.code}`),
            ...attribute("portabase.audit.id", event.id),
            ...attribute("portabase.audit.code", event.code),
            ...attribute("portabase.audit.outcome", event.outcome),
            ...attribute("portabase.audit.attempt_id", event.attemptId),
            ...attribute("portabase.audit.source", event.source),
            ...attribute("portabase.actor.type", event.actorType),
            ...attribute("portabase.actor.id", event.actorId),
            ...attribute("portabase.actor.label", event.actorLabel),
            ...attribute("portabase.organization.id", event.organizationId),
            ...attribute("portabase.target.type", event.targetType),
            ...attribute("portabase.target.id", event.targetId),
            ...attribute("portabase.target.label", event.targetLabel),
            ...attribute("client.address", event.ip),
            ...attribute("user_agent.original", event.userAgent),
            ...attribute("portabase.audit.data", JSON.stringify(event.data)),
        ],
    };
}

export function toExportRequest(settings: OtlpSettings, events: AuditEvent[]) {
    return {
        resourceLogs: [{
            resource: {attributes: [...attribute("service.name", settings.serviceName), ...attribute("service.version", settings.serviceVersion)]},
            scopeLogs: [{scope: {name: "portabase.audit"}, logRecords: events.map(toLogRecord)}],
        }],
    };
}

const settings = otlpSettings();
const queue: AuditEvent[] = [];
let dropped = 0;
let flushing: Promise<void> | null = null;

async function flush(): Promise<void> {
    if (!settings || queue.length === 0) return;
    const batch = queue.splice(0, BATCH_SIZE);
    try {
        const response = await fetch(settings.endpoint, {
            method: "POST",
            headers: {"Content-Type": "application/json", ...settings.headers},
            body: JSON.stringify(toExportRequest(settings, batch)),
            signal: AbortSignal.timeout(10_000),
        });
        if (response.status === 429 || response.status >= 500) throw new Error(`HTTP ${response.status}`);
        if (!response.ok) log.error({status: response.status, count: batch.length}, "OTLP endpoint refused audit events");
    } catch (error) {
        queue.unshift(...batch);
        log.warn({error, queued: queue.length}, "OTLP export failed, retrying at the next flush");
        return;
    }
    if (queue.length >= BATCH_SIZE) await flush();
}

function scheduleFlush(): void {
    flushing ??= flush().finally(() => {
        flushing = null;
    });
}

if (settings) setInterval(scheduleFlush, FLUSH_INTERVAL_MS).unref();

export function exportToOtlp(event: AuditEvent): void {
    if (!settings) return;
    queue.push(event);
    if (queue.length > MAX_QUEUED) {
        dropped += queue.splice(0, queue.length - MAX_QUEUED).length;
        log.error({dropped}, "OTLP queue full, oldest audit events not exported (they stay in the database)");
    }
    if (queue.length >= BATCH_SIZE) scheduleFlush();
}
