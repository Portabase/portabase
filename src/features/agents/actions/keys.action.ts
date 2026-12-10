"use server"
import {z} from "zod";
import {eq} from "drizzle-orm";
import {superAdminAction, userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import fs from "node:fs";
import {
    getBackupRootKey,
    getDatabaseBackupKey,
    getLegacyMasterKey,
    getMasterKeyRotationState,
    getMasterServerKeyContent,
    hasLegacyMasterKey,
    keyFilePath,
    MASTER_KEY_ROTATION_FLAG,
} from "@/features/agents/utils/keys.server";
import {assertCanOperateDatabase} from "@/features/database/utils/database-acl";
import {slugify} from "@/utils/slugify";

export const downloadDatabaseBackupKeyAction = userAction
    .metadata({audit: {code: 7104, target: {type: "database", id: (input) => input?.databaseId}}})
    .inputSchema(z.object({databaseId: z.uuid()}))
    .action(async ({parsedInput}) => {
        await assertCanOperateDatabase(parsedInput.databaseId).catch(() => {
            throw new ForbiddenError("Not authorized");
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

export const downloadMasterKeyAction = superAdminAction
    .metadata({audit: {code: 7101}}).action(async () => {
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

export const downloadBackupRootKeyAction = superAdminAction
    .metadata({audit: {code: 7102}}).action(async () => {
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

export const downloadLegacyMasterKeyAction = superAdminAction
    .metadata({audit: {code: 7103}}).action(async () => {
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

export const requestMasterKeyRotationAction = superAdminAction
    .metadata({audit: {code: 7110}}).action(async () => {
    const {legacyAgents} = await getMasterKeyRotationState();
    if (legacyAgents.length > 0) {
        return {success: false, message: `Regenerate the legacy agents first: ${legacyAgents.map((agent) => agent.name).join(", ")}`};
    }
    await fs.promises.writeFile(keyFilePath(MASTER_KEY_ROTATION_FLAG), "", {mode: 0o600});
    return {success: true, message: "The master key will be rotated at the next restart."};
});

export const cancelMasterKeyRotationAction = superAdminAction
    .metadata({audit: {code: 7111}}).action(async () => {
    await fs.promises.unlink(keyFilePath(MASTER_KEY_ROTATION_FLAG)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
    });
    return {success: true, message: "Master key rotation cancelled."};
});
