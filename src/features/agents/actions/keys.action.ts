"use server"
import {superAdminAction} from "@/lib/safe-actions/actions";
import {getBackupRootKey, getMasterServerKeyContent} from "@/features/agents/utils/keys.server";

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
