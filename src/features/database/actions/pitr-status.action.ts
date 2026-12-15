"use server"
import {z} from "zod";
import {and, eq, isNull} from "drizzle-orm";
import {userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {assertCanReadDatabase} from "@/features/database/utils/database-acl";
import {loadPitrStatus} from "@/features/database/services/log-archive.service";
import {supportsPointInTime} from "@/features/database/utils/backup-method";

export const getPitrStatusAction = userAction
    .metadata({audit: false})
    .inputSchema(z.object({databaseId: z.string()}))
    .action(async ({parsedInput}) => {
        try {
            await assertCanReadDatabase(parsedInput.databaseId);
        } catch {
            throw new ForbiddenError("Not authorized");
        }
        const source = await db.query.database.findFirst({
            where: and(eq(drizzleDb.schemas.database.id, parsedInput.databaseId), isNull(drizzleDb.schemas.database.deletedAt)),
            columns: {id: true, dbms: true, backupEngine: true},
        });
        if (!source || !supportsPointInTime(source)) return null;
        return loadPitrStatus(source.id);
    });
