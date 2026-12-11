import "server-only";
import {db} from "@/db";
import type {AuditEvent} from "@/db/schema/18_audit-event";
import {isAlertable} from "@/features/audit/catalog";
import {alertText} from "@/features/audit/outcome";
import {recordAudit} from "@/features/audit/record";
import {SYSTEM_ACTOR} from "@/features/audit/system";
import {allowOncePer} from "@/features/audit/throttle";
import {dispatchNotification} from "@/features/notifications/utils/notifications.dispatch";

const SETTINGS_TTL_MS = 30_000;
const ALERT_WINDOW_MS = 5 * 60_000;

type AlertSettings = {channelId: string | null; codes: number[]};
let cached: {at: number; value: AlertSettings} | null = null;

export function invalidateAlertSettings(): void {
    cached = null;
}

async function alertSettings(): Promise<AlertSettings> {
    if (cached && Date.now() - cached.at < SETTINGS_TTL_MS) return cached.value;
    const row = await db.query.setting.findFirst({columns: {auditAlertChannelId: true, auditAlertCodes: true}});
    const value = {channelId: row?.auditAlertChannelId ?? null, codes: row?.auditAlertCodes ?? []};
    cached = {at: Date.now(), value};
    return value;
}

export async function maybeAlert(row: AuditEvent): Promise<void> {
    if (row.outcome === "started" || !isAlertable(row.code)) return;
    const {channelId, codes} = await alertSettings();
    if (!channelId || !codes.includes(row.code)) return;
    const throttle = allowOncePer(`alert:${row.code}`, ALERT_WINDOW_MS);
    if (!throttle.allowed) return;
    const {title, message} = alertText(row, throttle.skipped);
    const payload = {id: row.id, code: row.code, outcome: row.outcome, occurredAt: row.occurredAt.toISOString(), actor: row.actorLabel, target: row.targetLabel};
    const result = await dispatchNotification(
        {event: "audit_alert", level: row.severity, title, message, data: payload},
        undefined,
        channelId,
        row.organizationId ?? undefined,
    );
    if (result.success || result.provider) return;
    await recordAudit({
        code: 8502,
        severity: row.severity,
        outcome: "failure",
        actor: SYSTEM_ACTOR,
        context: {source: "system"},
        organizationId: row.organizationId,
        target: {type: "notification_channel", id: channelId, label: null},
        data: {notification: {event: "audit_alert", title, message, payload}, error: result.error ?? "Alert not sent"},
    });
}
