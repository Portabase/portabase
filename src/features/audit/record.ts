import "server-only";
import {db} from "@/db";
import {auditEvent, type NewAuditEvent} from "@/db/schema/18_audit-event";
import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {type AuditInput, isUuid, sanitizeForStorage} from "@/features/audit/types";
import {exportToOtlp} from "@/features/audit/otel";
import {logger} from "@/lib/logger";
import {env} from "@/env.mjs";

const log = logger.child({module: "audit"});

export async function recordAudit(input: AuditInput): Promise<string | null> {
    const entry = AUDIT_CATALOG[input.code];
    const organizationInput = input.organizationId ?? null;
    const organizationId = isUuid(organizationInput) ? organizationInput : null;
    const values: NewAuditEvent = sanitizeForStorage({
        code: input.code,
        severity: input.severity ?? entry?.severity ?? "info",
        outcome: input.outcome,
        attemptId: isUuid(input.attemptId) ? input.attemptId : null,
        actorType: input.actor.type,
        actorId: input.actor.id ?? null,
        actorLabel: input.actor.label ?? null,
        organizationId,
        targetType: input.target?.type ?? null,
        targetId: input.target?.id ?? null,
        targetLabel: input.target?.label ?? null,
        source: input.context.source,
        ip: input.context.ip ?? null,
        userAgent: input.context.userAgent ?? null,
        data: {
            ...(input.actor.snapshot ? {actor: input.actor.snapshot} : {}),
            ...input.data,
            ...(organizationInput && !organizationId ? {organizationIdInput: organizationInput} : {}),
        },
    });
    try {
        return await insertAndAnnounce(values, entry?.key, entry?.title);
    } catch (error) {
        log.error({audit: true, key: entry?.key, event: values, error}, "Audit event not recorded");
        try {
            const {data: _unstorable, ...minimal} = values;
            return await insertAndAnnounce({...minimal, data: {recordError: error instanceof Error ? error.message : String(error)}}, entry?.key, entry?.title);
        } catch (retryError) {
            log.error({audit: true, key: entry?.key, error: retryError}, "Minimal audit event not recorded");
            return null;
        }
    }
}

async function insertAndAnnounce(values: NewAuditEvent, key: string | undefined, title: string | undefined): Promise<string> {
    const [row] = await db.insert(auditEvent).values(values).returning();
    if (env.AUDIT_STDOUT) log.info({audit: true, key, ...row}, title ?? `Audit event ${row.code}`);
    exportToOtlp(row);
    import("@/features/audit/alerts")
        .then(({maybeAlert}) => maybeAlert(row))
        .catch((error) => log.error({error, code: row.code}, "Audit alert failed"));
    return row.id;
}

export function startAttempt(input: Omit<AuditInput, "outcome" | "attemptId">): Promise<string | null> {
    return recordAudit({...input, outcome: "started"});
}

export async function finishAttempt(attemptId: string | null, input: Omit<AuditInput, "attemptId">): Promise<void> {
    await recordAudit({...input, attemptId});
}
