import { DatabaseWith } from "@/db/schema/07_database";
import { EventKind, EventPayload } from "@/features/notifications/types";
import { dispatchNotification } from "@/features/notifications/utils/notifications.dispatch";
import {db} from "@/db";
import {eq} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {resolveAlertPolicies} from "@/features/database/utils/policy-resolution";
import {formatLocalizedDate} from "@/utils/date-formatting";

export async function sendNotificationsBackupRestore(database: DatabaseWith, event: EventKind, override: {message?: string; title?: string} = {}) {

    const settings = await db.query.setting.findFirst({
        where: eq(drizzleDb.schemas.setting.name, "system"),
        with: { notificationChannel: true },
    });

    const defaultPolicy = settings?.notificationChannel
        ? [{
            id: null,
            notificationChannelId: settings.notificationChannel.id,
            enabled: settings.notificationChannel.enabled,
            eventKinds: ["error_backup" , "error_restore"]
        }]
        : [];

    const resolved = resolveAlertPolicies(database);
    const policiesToUse = resolved.length > 0
        ? resolved.filter(policy => policy.enabled && policy.eventKinds.includes(event))
        : defaultPolicy.filter(policy => policy.eventKinds.includes(event));

    if (!policiesToUse || policiesToUse.length === 0) {
        return [];
    }

    const promises = policiesToUse.map(alertPolicy => {
        const date = new Date();
        let level: "info" | "critical" = "info";
        let message = "";
        let error: string | null = null;

        switch (event) {
            case "error_backup":
            case "error_restore":
                level = "critical";
                message = `An error occurred during ${event.includes("backup") ? "backup" : "restore"} on ${formatLocalizedDate(date)}.`;
                error = "Check database connection or agent";
                break;
            case "success_backup":
            case "success_restore":
                level = "info";
                message = `${event.includes("backup") ? "Backup" : "Restore"} completed successfully at ${formatLocalizedDate(date)}.`;
                break;
            case "weekly_report":
                level = "info";
                message = `Weekly report generated at ${formatLocalizedDate(date)}.`;
                break;
        }

        const titleMap: Record<EventKind, string> = {
            error_backup: `Backup Notification`,
            error_restore: `Restore Notification`,
            success_backup: `Backup Notification`,
            success_restore: `Restore Notification`,
            weekly_report: `Weekly Report Notification`,
            error_health_agent: "Health Agent Notification",
            error_health_database: "Health Database Notification",
            error_backup_missing: "Backup File Missing",
            success_backup_recovered: "Backup File Recovered",
        };

        const payload: EventPayload = {
            title: override.title ?? titleMap[event],
            message: override.message ?? message,
            level: level,
            event: event,
            data: {
                host: database.name,
                databaseName: database.name,
                id: database.id,
                agentDatabaseId: database.agentDatabaseId,
                error,
            },
        };

        return dispatchNotification(payload, alertPolicy.id == null ? undefined : alertPolicy.id, alertPolicy.id ? undefined : alertPolicy.notificationChannelId, undefined);
    });


    return Promise.all(promises);
}