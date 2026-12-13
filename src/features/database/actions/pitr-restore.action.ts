"use server"
import {z} from "zod";
import {and, eq, isNull} from "drizzle-orm";
import {userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {ServerActionResult} from "@/types/action-type";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {Restoration} from "@/db/schema/07_database";
import {assertCanOperateDatabase} from "@/features/database/utils/database-acl";
import {nearestRestorable, restorableStretches, selectForTarget} from "@/features/database/utils/log-window";
import {basesOnChannel, loadLogWindow} from "@/features/database/services/log-archive.service";
import {logger} from "@/lib/logger";

const log = logger.child({module: "actions/pitr-restore"});

const refusal = (message: string) => ({
    success: false as const,
    actionError: {message, status: 409, messageParams: {}},
});

export const createPointInTimeRestorationAction = userAction
    .metadata({audit: {code: 6101, target: {type: "database", id: (input) => input?.databaseId}}})
    .inputSchema(
        z.object({
            databaseId: z.string(),
            storageChannelId: z.string(),
            targetAt: z.iso.datetime({offset: true}).nullable(),
        })
    )
    .action(async ({parsedInput}): Promise<ServerActionResult<Restoration>> => {
        try {
            await assertCanOperateDatabase(parsedInput.databaseId);
        } catch {
            throw new ForbiddenError("Not authorized");
        }
        try {
            const targetAt = parsedInput.targetAt === null ? null : new Date(parsedInput.targetAt);
            const logWindow = await loadLogWindow(parsedInput.databaseId);
            const bases = basesOnChannel(logWindow, parsedInput.storageChannelId);
            const selection = selectForTarget(bases, logWindow.archives, logWindow.copies, parsedInput.storageChannelId, targetAt);
            if (!selection) {
                if (targetAt === null) return refusal("No point in time can be restored from this storage.");
                const nearest = nearestRestorable(
                    restorableStretches(bases, logWindow.archives, logWindow.copies, parsedInput.storageChannelId),
                    targetAt,
                );
                const alternatives = [nearest.before && `latest before: ${nearest.before.toISOString()}`, nearest.after && `earliest after: ${nearest.after.toISOString()}`]
                    .filter(Boolean)
                    .join(", ");
                return refusal(`${targetAt.toISOString()} cannot be restored from this storage${alternatives ? ` (${alternatives})` : ""}.`);
            }
            const [baseCopy] = await db
                .select()
                .from(drizzleDb.schemas.backupStorage)
                .where(and(
                    eq(drizzleDb.schemas.backupStorage.backupId, selection.base.backupId),
                    eq(drizzleDb.schemas.backupStorage.storageChannelId, parsedInput.storageChannelId),
                    eq(drizzleDb.schemas.backupStorage.status, "success"),
                    isNull(drizzleDb.schemas.backupStorage.deletedAt),
                ));
            if (!baseCopy) return refusal("The base backup is not available on this storage.");
            const [restoration] = await db
                .insert(drizzleDb.schemas.restoration)
                .values({
                    databaseId: parsedInput.databaseId,
                    backupId: selection.base.backupId,
                    backupStorageId: baseCopy.id,
                    status: "waiting",
                    logReplay: true,
                    logTargetAt: targetAt,
                })
                .returning();
            return {
                success: true,
                value: restoration,
                actionSuccess: {
                    message: "Restoration has been successfully created.",
                    messageParams: {restorationId: restoration.id},
                },
            };
        } catch (error) {
            log.error({error, databaseId: parsedInput.databaseId}, "Failed to create a point-in-time restoration");
            return {
                success: false,
                actionError: {
                    message: "Failed to create restoration.",
                    status: 500,
                    messageParams: {message: "Error creating the restoration"},
                },
            };
        }
    });
