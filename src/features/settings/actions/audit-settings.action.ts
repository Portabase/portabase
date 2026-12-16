"use server";

import {eq} from "drizzle-orm";
import {z} from "zod";
import {db} from "@/db";
import {setting, type Setting} from "@/db/schema/01_setting";
import {superAdminAction} from "@/lib/safe-actions/actions";
import type {ServerActionResult} from "@/types/action-type";
import {withUpdatedAt} from "@/db/utils";
import {invalidateAlertSettings} from "@/features/audit/alerts";

export const updateAuditSettingsAction = superAdminAction
    .metadata({audit: {code: 9005, target: {type: "settings", id: () => "system"}}})
    .inputSchema(z.object({
        auditStorageChannelId: z.uuid().nullable(),
        auditAlertChannelId: z.uuid().nullable().optional(),
        auditAlertCodes: z.array(z.number().int()).optional(),
    }))
    .action(async ({parsedInput}): Promise<ServerActionResult<Setting>> => {
        const [updated] = await db
            .update(setting)
            .set(withUpdatedAt({
                auditStorageChannelId: parsedInput.auditStorageChannelId,
                ...(parsedInput.auditAlertChannelId !== undefined ? {auditAlertChannelId: parsedInput.auditAlertChannelId} : {}),
                ...(parsedInput.auditAlertCodes ? {auditAlertCodes: parsedInput.auditAlertCodes} : {}),
            }))
            .where(eq(setting.name, "system"))
            .returning();
        invalidateAlertSettings();
        if (!updated) return {success: false, actionError: {message: "Settings not found.", status: 404}};
        return {success: true, value: updated, actionSuccess: {message: "Audit settings saved."}};
    });
