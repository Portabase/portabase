"use server"
import {z} from "zod";
import {eq} from "drizzle-orm";
import {ActionError, superAdminAction, userAction} from "@/lib/safe-actions/actions";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {getBackupRootKey, getDatabaseBackupKey, getLegacyMasterKey, getMasterServerKeyContent, hasLegacyMasterKey} from "@/features/agents/utils/keys.server";
import {assertCanOperateDatabase} from "@/features/database/utils/database-acl";
import {slugify} from "@/utils/slugify";

export const downloadDatabaseBackupKeyAction = userAction
    .inputSchema(z.object({databaseId: z.uuid()}))
    .action(async ({parsedInput}) => {
        await assertCanOperateDatabase(parsedInput.databaseId).catch(() => {
            throw new ActionError("Not authorized");
        });
        const database = await db.query.database.findFirst({
            where: eq(drizzleDb.schemas.database.id, parsedInput.databaseId),
            columns: {name: true, agentDatabaseId: true},
        });
        if (!database?.agentDatabaseId) {
            return {success: false as const, message: "This database has no backup key."};
        }
        return {
            success: true as const,
            data: (await getDatabaseBackupKey(database.agentDatabaseId)).toString("base64"),
            fileName: `${slugify(database.name)}-${database.agentDatabaseId.slice(0, 8)}-backup-key.bin`,
        };
    });

export const downloadMasterKeyAction = superAdminAction.action(async () => {
    try {
        const fileBuffer = await getMasterServerKeyContent();
        return {
            success: true,
            data: fileBuffer.toString("base64"),
        };
    } catch (error) {
        return {
            success: false,
            message: "Unable to download master key",
        };
    }
});

export const downloadBackupRootKeyAction = superAdminAction.action(async () => {
    try {
        return {
            success: true,
            data: (await getBackupRootKey()).toString("base64"),
        };
    } catch {
        return {
            success: false,
            message: "Unable to download backup root key",
        };
    }
});

export const downloadLegacyMasterKeyAction = superAdminAction.action(async () => {
    try {
        if (!(await hasLegacyMasterKey())) {
            return {success: false, message: "No legacy key: the master key was never rotated"};
        }
        return {
            success: true,
            data: (await getLegacyMasterKey()).toString("base64"),
        };
    } catch {
        return {
            success: false,
            message: "Unable to download legacy key",
        };
    }
});
