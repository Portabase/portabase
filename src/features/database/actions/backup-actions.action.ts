"use server"
import {userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {ServerActionResult} from "@/types/action-type";
import {z} from "zod";
import {db} from "@/db";
import {and, eq, isNull, sql} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {Backup, Restoration} from "@/db/schema/07_database";
import {withUpdatedAt} from "@/db/utils";
import {deleteBackupService, deleteBackupStorageObject} from "@/lib/tasks/database/utils/backup-delete.service";
import {getBackupDownloadUrlService} from "@/features/database/services/backup-download.service";
import {assertCanOperateDatabase} from "@/features/database/utils/database-acl";
import {isReplica} from "@/features/database/utils/backup-method";
import {descendantIdsOf} from "@/features/database/utils/physical-chain";
import {loadChain} from "@/features/database/services/physical-chain.service";

async function authorize(databaseId: string): Promise<void> {
    try {
        await assertCanOperateDatabase(databaseId);
    } catch {
        throw new ForbiddenError("Not authorized");
    }
}


export const downloadBackupAction = userAction
    .metadata({audit: {code: 6003, target: {type: "backup_storage", id: (input) => input?.backupStorageId}}}).inputSchema(
    z.object({
        backupStorageId: z.string(),
    })
).action(async ({parsedInput}): Promise<ServerActionResult<string>> => {
    const {backupStorageId} = parsedInput;
    try {

        const backupStorage = await db.query.backupStorage.findFirst({
            where: eq(drizzleDb.schemas.backupStorage.id, backupStorageId),
            with: {backup: {columns: {databaseId: true}}},
        });

        if (!backupStorage) {
            return {
                success: false,
                actionError: {
                    message: "Backup storage not found.",
                    status: 404,
                    messageParams: {backupStorageId: backupStorageId},
                },
            };
        }
        await authorize(backupStorage.backup.databaseId);
        const result = await getBackupDownloadUrlService(backupStorageId);
        if (!result.ok) {
            return {
                success: false,
                actionError: {
                    message: result.error,
                    status: result.status,
                    messageParams: {backupStorageId: backupStorageId},
                },
            };
        }
        return {
            success: true,
            value: result.url,
            actionSuccess: {
                message: "Backup Storage downloaded successfully.",
                messageParams: {backupStorageId: backupStorageId},
            },
        };
    } catch (error) {
        console.error("Error:", error);
        return {
            success: false,
            actionError: {
                message: "Failed to get presigned url.",
                status: 500,
                cause: error instanceof Error ? error.message : "Unknown error",
                messageParams: {backupStorageId: backupStorageId},
            },
        };
    }
});


export const createRestorationBackupAction = userAction
    .metadata({audit: {code: 6101, target: {type: "backup", id: (input) => input?.backupId}}})
    .inputSchema(
        z.object({
            backupId: z.string(),
            databaseId: z.string(),
            backupStorageId: z.string(),
        })
    )
    .action(async ({parsedInput}): Promise<ServerActionResult<Restoration>> => {
        await authorize(parsedInput.databaseId);
        try {
            const backupStorage = await db.query.backupStorage.findFirst({
                where: eq(drizzleDb.schemas.backupStorage.id, parsedInput.backupStorageId),
                with: {backup: {columns: {databaseId: true}}},
            });
            // Only a backup of this database can be restored into it.
            if (
                !backupStorage ||
                backupStorage.backupId !== parsedInput.backupId ||
                backupStorage.backup.databaseId !== parsedInput.databaseId ||
                backupStorage.status !== "success"
            ) {
                return {
                    success: false,
                    actionError: {
                        message: "Backup storage is not available for restore.",
                        status: 409,
                        messageParams: {backupStorageId: parsedInput.backupStorageId},
                    },
                };
            }
            if (backupStorage.presence === "missing") {
                return {
                    success: false,
                    actionError: {
                        message: "This backup file is missing and cannot be restored.",
                        status: 409,
                        messageParams: {backupStorageId: parsedInput.backupStorageId},
                    },
                };
            }
            if (isReplica(backupStorage.engine)) {
                return {
                    success: false,
                    actionError: {
                        message: "A replica cannot be restored.",
                        status: 409,
                        messageParams: {backupStorageId: parsedInput.backupStorageId},
                    },
                };
            }

            const restorationData = await db
                .insert(drizzleDb.schemas.restoration)
                .values({
                    databaseId: parsedInput.databaseId,
                    backupId: parsedInput.backupId,
                    backupStorageId: parsedInput.backupStorageId,
                    status: "waiting",
                })
                .returning()
                .execute();

            const createdRestoration = restorationData[0];

            return {
                success: true,
                value: createdRestoration,
                actionSuccess: {
                    message: "Restoration has been successfully created.",
                    messageParams: {restorationId: createdRestoration.id},
                },
            };
        } catch (error) {
            return {
                success: false,
                actionError: {
                    message: "Failed to create restoration.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                    messageParams: {message: "Error creating the restoration"},
                },
            };
        }
    });


export const deleteBackupStorageAction = userAction
    .metadata({audit: {code: 6005, target: {type: "backup_storage", id: (input) => input?.backupStorageId}}})
    .inputSchema(
        z.object({
            backupId: z.string(),
            databaseId: z.string(),
            backupStorageId: z.string(),
        })
    )
    .action(async ({parsedInput}): Promise<ServerActionResult<Backup>> => {
        const {backupId, databaseId, backupStorageId} = parsedInput;
        await authorize(databaseId);

        try {
            const backup = await db.query.backup.findFirst({
                where: and(eq(drizzleDb.schemas.backup.id, backupId), eq(drizzleDb.schemas.backup.databaseId, databaseId)),
                with: {database: {columns: {agentDatabaseId: true, backupEngine: true}}},
            });

            if (!backup) {
                return {
                    success: false,
                    actionError: {
                        message: "Backup not found.",
                        status: 404,
                        messageParams: {backupStorageId: backupStorageId},
                    },
                }
            }

            const backupStorage = await db.query.backupStorage.findFirst({
                where: and(
                    eq(drizzleDb.schemas.backupStorage.id, backupStorageId),
                    eq(drizzleDb.schemas.backupStorage.backupId, backupId),
                ),
            });

            if (!backupStorage) {
                return {
                    success: false,
                    actionError: {
                        message: "Backup storage not found.",
                        status: 404,
                        messageParams: {backupStorageId: backupStorageId},
                    },
                };
            }

            if (backup.database.backupEngine === "physical") {
                const {nodes} = await loadChain(databaseId);
                for (const descendantId of descendantIdsOf(nodes, backupId)) {
                    const descendantRows = await db.query.backupStorage.findMany({
                        where: and(
                            eq(drizzleDb.schemas.backupStorage.backupId, descendantId),
                            eq(drizzleDb.schemas.backupStorage.storageChannelId, backupStorage.storageChannelId),
                            isNull(drizzleDb.schemas.backupStorage.deletedAt),
                        ),
                    });
                    for (const descendantRow of descendantRows) {
                        const descendantResult = await deleteBackupStorageObject(descendantRow, backup.database.agentDatabaseId);
                        if (!descendantResult.deleted) {
                            return {
                                success: false,
                                actionError: {
                                    message: descendantResult.error ?? "Failed to delete a dependent backup.",
                                    status: 409,
                                    messageParams: {backupStorageId: backupStorageId},
                                },
                            };
                        }
                    }
                    const [{liveRows}] = await db
                        .select({liveRows: sql<number>`count(*)`})
                        .from(drizzleDb.schemas.backupStorage)
                        .where(and(
                            eq(drizzleDb.schemas.backupStorage.backupId, descendantId),
                            isNull(drizzleDb.schemas.backupStorage.deletedAt),
                        ));
                    if (Number(liveRows) === 0) {
                        await db
                            .update(drizzleDb.schemas.backup)
                            .set(withUpdatedAt({deletedAt: new Date()}))
                            .where(eq(drizzleDb.schemas.backup.id, descendantId));
                        await db.delete(drizzleDb.schemas.backupManifest).where(eq(drizzleDb.schemas.backupManifest.backupId, descendantId));
                    }
                }
            }

            const result = await deleteBackupStorageObject(backupStorage, backup.database.agentDatabaseId);
            if (!result.deleted) {
                return {
                    success: false,
                    actionError: {
                        message: result.error ?? "Failed to delete backup.",
                        status: 409,
                        messageParams: {backupStorageId: backupStorageId},
                    },
                };
            }

            const [{count}] = await db
                .select({count: sql<number>`count(*)`})
                .from(drizzleDb.schemas.backupStorage)
                .where(
                    and(
                        eq(drizzleDb.schemas.backupStorage.backupId, backupId),
                        isNull(drizzleDb.schemas.backupStorage.deletedAt),
                    )
                );

            if (Number(count) === 0) {
                await db
                    .update(drizzleDb.schemas.backup)
                    .set(withUpdatedAt({
                        deletedAt: new Date(),
                        status: backup.status === "ongoing" ? "failed" : backup.status
                    }))
                    .where(and(eq(drizzleDb.schemas.backup.id, backupId), eq(drizzleDb.schemas.backup.databaseId, databaseId)))
                await db.delete(drizzleDb.schemas.backupManifest).where(eq(drizzleDb.schemas.backupManifest.backupId, backupId));
            }

            return {
                success: true,
                value: backup,
                actionSuccess: {
                    message: `Backup deleted successfully.`,
                },
            };
        } catch (error) {
            return {
                success: false,
                actionError: {
                    message: "Failed to delete backup.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                    messageParams: {message: "Error deleting the backup"},
                },
            };
        }
    });


export const deleteBackupAction = userAction
    .metadata({audit: {code: 6002, target: {type: "backup", id: (input) => input?.backupId}}})
    .inputSchema(
        z.object({
            backupId: z.string(),
            databaseId: z.string(),
        })
    )
    .action(async ({parsedInput}): Promise<ServerActionResult<Backup>> => {
        const {backupId, databaseId} = parsedInput;
        await authorize(databaseId);

        try {
            const result = await deleteBackupService(backupId, databaseId);

            if (!result.ok) {
                return {
                    success: false,
                    actionError: {
                        message: result.error ?? "Failed to delete backup.",
                        status: result.error === "Backup not found." ? 404 : 409,
                        messageParams: {backupId: backupId},
                    },
                }
            }

            return {
                success: true,
                actionSuccess: {
                    message: `Backup deleted successfully (ref: ${parsedInput.backupId}).`,
                },
            };
        } catch (error) {
            return {
                success: false,
                actionError: {
                    message: "Failed to delete backup.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                    messageParams: {message: "Error deleting the backup"},
                },
            };
        }
    });
