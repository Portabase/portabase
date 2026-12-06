"use server"
import {ActionError, userAction} from "@/lib/safe-actions/actions";
import {assertCanOperateDatabase} from "@/features/database/utils/database-acl";
import {ServerActionResult} from "@/types/action-type";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {Backup} from "@/db/schema/07_database";
import {v4 as uuidv4} from "uuid";
import {and, eq, isNull, like} from "drizzle-orm";
import {z} from "zod";
import {storeBackupFiles} from "@/features/storages/utils/storages.helpers";
import {inspectUpload, InvalidUploadError, packToTarGz} from "@/features/database/utils/archive-inspect";


export const uploadBackupAction = userAction
    .inputSchema(z.instanceof(FormData))
    .action(async ({parsedInput: formData}): Promise<ServerActionResult<Backup>> => {
        const databaseId = formData.get("databaseId") as string;
        // An imported archive becomes a restorable backup of that database.
        await assertCanOperateDatabase(databaseId).catch(() => {
            throw new ActionError("Not authorized");
        });
        try {
            const file = formData.get("file") as File;

            const database = await db.query.database.findFirst({
                where: and(
                    eq(drizzleDb.schemas.database.id, databaseId),
                    isNull(drizzleDb.schemas.database.deletedAt),
                ),
                with: {
                    project: {with: {storagePolicies: true}},
                    alertPolicies: true,
                    storagePolicies: true
                }
            });

            if (!database) {
                return {
                    success: false,
                    actionError: {
                        message: "Database does not exist",
                        status: 500,
                        cause: "Unknown error",
                    },
                };
            }

            const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
            if (file.size > MAX_UPLOAD_BYTES) {
                return {
                    success: false,
                    actionError: {
                        message: "File exceeds the 2 GB upload limit.",
                        status: 413,
                        cause: "File too large",
                    },
                };
            }

            const arrayBuffer = await file.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);

            let inspection;
            try {
                const agent = database.agentId
                    ? await db.query.agent.findFirst({
                        where: eq(drizzleDb.schemas.agent.id, database.agentId),
                        columns: {id: true, keyGeneration: true},
                    })
                    : undefined;
                const heldKeys = await db
                    .selectDistinct({encryptionKey: drizzleDb.schemas.backupStorage.encryptionKey})
                    .from(drizzleDb.schemas.backupStorage)
                    .innerJoin(drizzleDb.schemas.backup, eq(drizzleDb.schemas.backup.id, drizzleDb.schemas.backupStorage.backupId))
                    .where(and(
                        eq(drizzleDb.schemas.backup.databaseId, database.id),
                        like(drizzleDb.schemas.backupStorage.encryptionKey, "db:%"),
                    ));
                const allowedGeneratedIds = [
                    ...(database.agentDatabaseId ? [database.agentDatabaseId] : []),
                    ...heldKeys.flatMap(({encryptionKey}) => encryptionKey ? [encryptionKey.slice(3)] : []),
                ];
                inspection = await inspectUpload(buffer, database.dbms, file.name, agent ?? null, allowedGeneratedIds);
            } catch (error) {
                if (error instanceof InvalidUploadError) {
                    return {
                        success: false,
                        actionError: {
                            message: error.message,
                            status: 400,
                            cause: "Invalid backup archive",
                        },
                    };
                }
                throw error;
            }

            let fileBuffer: Buffer = buffer;
            if (inspection.kind === "wrap" && inspection.innerName) {
                fileBuffer = await packToTarGz(buffer, inspection.innerName);
            }

            const uuid = uuidv4();
            const fileName = `${uuid}${inspection.storeExtension}`;


            const [backup] = await db
                .insert(drizzleDb.schemas.backup)
                .values({
                    imported: true,
                    status: 'ongoing',
                    databaseId: database.id,
                })
                .returning();

            await storeBackupFiles(backup, database, fileBuffer, fileName, inspection.encryptionKey ?? null)

            return {
                success: true,
                value: backup,
                actionSuccess: {
                    message: `Backup successfully imported`,
                },
            };

        } catch (error) {
            return {
                success: false,
                actionError: {
                    message: "Failed to import backup.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                },
            };
        }
    });

