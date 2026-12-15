import "server-only";

import {db} from "@/db";
import * as drizzleDb from "@/db";
import {and, eq, gte, isNotNull, isNull, lt} from "drizzle-orm";
import {dispatchNotification} from "@/features/notifications/utils/notifications.dispatch";
import {EventPayload} from "@/features/notifications/types";
import {logger} from "@/lib/logger";
import {resolveAlertPolicies} from "@/features/database/utils/policy-resolution";

const log = logger.child({module: "tasks/healthcheck"});

export async function getHealthLast12hLogs({id}: { id: string }) {
    const now = new Date();
    const since = new Date(now.getTime() - 12 * 60 * 60 * 1000);

    return db
        .select()
        .from(drizzleDb.schemas.healthcheckLog)
        .where(
            and(
                eq(drizzleDb.schemas.healthcheckLog.objectId, id),
                gte(drizzleDb.schemas.healthcheckLog.date, since),
            ),
        );
}

export async function getHealthLast12hPoints({id}: { id: string }) {
    const since = new Date(Date.now() - 12 * 60 * 60 * 1000);

    return db
        .select({
            date: drizzleDb.schemas.healthcheckLog.date,
            status: drizzleDb.schemas.healthcheckLog.status,
        })
        .from(drizzleDb.schemas.healthcheckLog)
        .where(
            and(
                eq(drizzleDb.schemas.healthcheckLog.objectId, id),
                gte(drizzleDb.schemas.healthcheckLog.date, since),
            ),
        );
}

export async function deleteHealthLogsOlderThan12h() {
    const threshold = new Date(Date.now() - 12 * 60 * 60 * 1000);

    const result = await db
        .delete(drizzleDb.schemas.healthcheckLog)
        .where(lt(drizzleDb.schemas.healthcheckLog.date, threshold));
    const deletedCount = result.rowCount ?? 0;

    log.info(
        {name: "deleteHealthLogsOlderThan12h"},
        `Number of logs deleted: ${deletedCount}`,
    );

    return deletedCount;
}

export async function checkAgentsHealthError() {
    const agents = await db.query.agent.findMany({
        where: and(
            isNotNull(drizzleDb.schemas.agent.lastContact),
            isNull(drizzleDb.schemas.agent.deletedAt),
            eq(drizzleDb.schemas.agent.isArchived, false),
        ),
    });

    const settings = await db.query.setting.findFirst({
        where: (fields, {eq}) => eq(fields.name, "system"),
    });

    if (!settings) {
        throw new Error("System settings not found");
    }

    if (!settings.defaultNotificationChannelId) {
        log.error(
            {name: "checkAgentsHealthError"},
            `No default notification channel id found.`,
        );
        return;
    }

    const now = new Date();

    for (const agent of agents) {
        if (!agent.lastContact) continue;

        const lastContactDate = new Date(agent.lastContact);
        const diffMinutes = (now.getTime() - lastContactDate.getTime()) / 1000 / 60;

        if (diffMinutes > 10) {
            if ((agent.healthErrorCount ?? 0) < 3) {
                const newHealthErrorCount = (agent.healthErrorCount ?? 0) + 1;
                await db
                    .update(drizzleDb.schemas.agent)
                    .set({
                        healthErrorCount: newHealthErrorCount,
                    })
                    .where(eq(drizzleDb.schemas.agent.id, agent.id));

                const payload: EventPayload = {
                    title: "Agent down",
                    message: `Agent ${agent.name} is down, (notification number: ${newHealthErrorCount}/3)`,
                    level: "critical",
                    event: "error_health_agent",
                    data: {
                        agent: agent.name,
                        id: agent.id,
                        error: "Agent is down",
                    },
                };
                log.info(
                    {name: "checkAgentsHealthError", payload: payload},
                    `Agent Healthcheck Notification`,
                );

                await dispatchNotification(
                    payload,
                    undefined,
                    settings.defaultNotificationChannelId,
                    undefined,
                );
            }
        }
    }
}

export async function checkDatabasesHealthError() {
    const databases = await db.query.database.findMany({
        where: and(
            isNotNull(drizzleDb.schemas.database.lastContact),
            isNull(drizzleDb.schemas.database.deletedAt),
        ),
        with: {
            agent: true,
            alertPolicies: true,
            project: {with: {alertPolicies: true}},
        },
    });

    const now = new Date();

    for (const database of databases) {
        if (!database.lastContact) continue;

        const lastContactDate = new Date(database.lastContact);
        const diffMinutes = (now.getTime() - lastContactDate.getTime()) / 1000 / 60;

        if (diffMinutes > 10) {
            if ((database.agent?.healthErrorCount ?? 0) >= 3) {
                continue;
            }

            if ((database.healthErrorCount ?? 0) < 3) {
                const newHealthErrorCount = (database.healthErrorCount ?? 0) + 1;
                await db
                    .update(drizzleDb.schemas.database)
                    .set({
                        healthErrorCount: newHealthErrorCount,
                    })
                    .where(eq(drizzleDb.schemas.database.id, database.id));

                const settings = await db.query.setting.findFirst({
                    where: eq(drizzleDb.schemas.setting.name, "system"),
                    with: {notificationChannel: true},
                });

                const defaultPolicy = settings?.notificationChannel
                    ? [
                        {
                            id: null,
                            notificationChannelId: settings.notificationChannel.id,
                            enabled: settings.notificationChannel.enabled,
                            eventKinds: ["error_health_database"],
                        },
                    ]
                    : [];

                const resolved = resolveAlertPolicies(database);
                const policiesToUse = resolved.length > 0
                    ? resolved.filter(
                        (policy) =>
                            policy.enabled &&
                            policy.eventKinds.includes("error_health_database"),
                    )
                    : defaultPolicy;

                if (!policiesToUse || policiesToUse.length === 0) {
                    continue;
                }

                const promises = policiesToUse.map((alertPolicy) => {
                    const payload: EventPayload = {
                        title: "Database down",
                        message: `Database ${database.name} is down, (notification number: ${newHealthErrorCount}/3)`,
                        level: "critical",
                        event: "error_health_database",
                        data: {
                            agent: database.name,
                            databaseName: database.name,
                            id: database.id,
                            error: "Database is down",
                        },
                    };

                    log.info(
                        {name: "checkDatabasesHealthError", payload: payload},
                        `Database Healthcheck Notification`,
                    );

                    return dispatchNotification(
                        payload,
                        alertPolicy.id == null ? undefined : alertPolicy.id,
                        alertPolicy.id ? undefined : alertPolicy.notificationChannelId,
                        undefined,
                    );
                });

                await Promise.all(promises);
            }
        }
    }
}
