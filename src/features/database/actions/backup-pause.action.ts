"use server";

import {z} from "zod";
import {ActionError, ForbiddenError, userAction} from "@/lib/safe-actions/actions";
import {assertCanManagePolicyScope} from "@/features/database/utils/database-acl";
import {setBackupPaused} from "@/features/database/services/backup-pause.service";

export const setBackupPausedAction = userAction
    .metadata({audit: {code: 5021, input: (input) => ({paused: input?.paused}), target: {type: "database", id: (input) => input?.databaseId}}})
    .inputSchema(z.object({databaseId: z.uuid(), paused: z.boolean()}))
    .action(async ({parsedInput}) => {
        await assertCanManagePolicyScope({type: "database", id: parsedInput.databaseId}).catch(() => {
            throw new ForbiddenError("Not authorized");
        });
        const database = await setBackupPaused(parsedInput.databaseId, parsedInput.paused);
        if (!database) throw new ActionError("Database not found");
        return {data: {id: database.id, backupPaused: database.backupPaused}};
    });
