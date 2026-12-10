"use server";
import { sql, type SQL } from "drizzle-orm";
import { systemAdminAction } from "@/lib/safe-actions/actions";
import { inArray, not } from "drizzle-orm";
import { auditEvent } from "@/db/schema/18_audit-event";
import { countNotificationHistory, getNotificationHistory, notificationField } from "@/db/services/notification-log";

function textCondition(expression: SQL, values: readonly string[] | undefined, operator: "is" | "is_not" | undefined): SQL | undefined {
    if (!values || values.length === 0) return undefined;
    return operator === "is_not" ? not(inArray(expression, [...values])) : inArray(expression, [...values]);
}
import { FetchNotificationLogsSchema } from "@/features/notifications/actions/notification-log-list.schema";

export const fetchNotificationLogsAction = systemAdminAction
    .metadata({audit: false})
    .inputSchema(FetchNotificationLogsSchema)
    .action(async ({ parsedInput }) => {
        const { page, pageSize } = parsedInput;

        const conditions = [
            textCondition(sql`${auditEvent.code}::text`, parsedInput.status?.map((status) => status === "delivered" ? "8501" : "8502"), parsedInput.statusOperator),
            textCondition(notificationField("event"), parsedInput.event, parsedInput.eventOperator),
            textCondition(notificationField("provider"), parsedInput.provider, parsedInput.providerOperator),
        ].filter((condition): condition is SQL => condition !== undefined);

        const [data, total] = await Promise.all([
            getNotificationHistory({ conditions, limit: pageSize, offset: (page - 1) * pageSize }),
            countNotificationHistory(conditions),
        ]);

        return {
            data,
            meta: {
                total,
                page,
                pageSize,
                totalPages: Math.ceil(total / pageSize),
            },
        };
    });
