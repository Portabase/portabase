import type {Metadata} from "next";
import {and, count, desc, eq, gte, isNotNull, isNull} from "drizzle-orm";
import {db} from "@/db";
import {auditSeal} from "@/db/schema/18_audit-event";
import {notificationChannel} from "@/db/schema/09_notification-channel";
import {Page, PageContent, PageHeader, PageTitle} from "@/features/layout/components/page";
import {AuditLogsList} from "@/features/audit/components/audit-logs-list";
import {AuditSealStatus} from "@/features/audit/components/audit-seal-status";
import {auditFiltersConfig} from "@/features/audit/filters-config";
import {oldestCompleteDay} from "@/features/audit/tasks/lock";
import {describeCron, nextRuns} from "@/features/database/utils/cron-schedule";
import {env} from "@/env.mjs";
import {requireAdmin} from "@/lib/acl/require-admin";

export const metadata: Metadata = {
    title: "Audit logs",
};

export default async function RoutePage() {
    await requireAdmin();
    const uploadWindow = gte(auditSeal.day, oldestCompleteDay());
    const [organizations, settings, [lastSeal], [pending], [lastError]] = await Promise.all([
        db.query.organization.findMany({columns: {id: true, name: true}}),
        db.query.setting.findFirst({columns: {auditStorageChannelId: true, auditAlertChannelId: true, auditAlertCodes: true}}),
        db.select({day: auditSeal.day}).from(auditSeal).orderBy(desc(auditSeal.day)).limit(1),
        db.select({total: count()}).from(auditSeal).where(and(isNull(auditSeal.uploadedAt), uploadWindow)),
        db.select({error: auditSeal.uploadError}).from(auditSeal).where(and(isNotNull(auditSeal.uploadError), uploadWindow)).orderBy(desc(auditSeal.day)).limit(1),
    ]);
    const alertChannel = settings?.auditAlertChannelId
        ? await db.query.notificationChannel.findFirst({columns: {enabled: true}, where: eq(notificationChannel.id, settings.auditAlertChannelId)})
        : undefined;
    return (
        <Page>
            <PageHeader>
                <PageTitle>Audit logs</PageTitle>
            </PageHeader>
            <PageContent className="flex flex-col gap-4">
                <AuditSealStatus
                    lastSealedDay={lastSeal?.day ?? null}
                    pendingUploads={pending?.total ?? 0}
                    lastUploadError={lastError?.error ?? null}
                    offsiteConfigured={Boolean(settings?.auditStorageChannelId)}
                    alertsUndeliverable={(settings?.auditAlertCodes.length ?? 0) > 0 && !alertChannel?.enabled}
                    schedule={{
                        expression: env.AUDIT_SEAL_CRON,
                        description: describeCron(env.AUDIT_SEAL_CRON),
                        timeZone: "UTC",
                        nextRun: nextRuns(env.AUDIT_SEAL_CRON, new Date(), 1, 400, "UTC")[0]?.toISOString() ?? null,
                    }}
                />
                <AuditLogsList scope={{kind: "instance"}} filtersConfig={auditFiltersConfig(organizations)}/>
            </PageContent>
        </Page>
    );
}
