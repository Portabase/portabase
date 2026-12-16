"use server"
import {z} from "zod";
import {userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {getHealthLast12hPoints} from "@/db/services/healthcheck";
import {assertCanReadDatabase} from "@/features/database/utils/database-acl";

export const getDatabaseHealthAction = userAction
    .metadata({audit: false})
    .inputSchema(z.object({databaseId: z.string()}))
    .action(async ({parsedInput}) => {
        try {
            await assertCanReadDatabase(parsedInput.databaseId);
        } catch {
            throw new ForbiddenError("Not authorized");
        }
        return getHealthLast12hPoints({id: parsedInput.databaseId});
    });
