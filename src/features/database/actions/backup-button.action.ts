"use server";

import {z} from "zod";
import {and, eq, inArray} from "drizzle-orm";
import {db} from "@/db";
import {ServerActionResult} from "@/types/action-type";
import * as drizzleDb from "@/db";
import {Backup} from "@/db/schema/07_database";
import {withUpdatedAt} from "@/db/utils";
import {userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {assertCanOperateDatabase} from "@/features/database/utils/database-acl";

export const backupButtonAction = userAction
    .metadata({audit: {code: 6001, target: {type: "database", id: (input) => input}}}).inputSchema(z.string()).action(async ({parsedInput}): Promise<ServerActionResult<Backup>> =>
    createWaitingBackup(parsedInput, false));

// Physical sources only: the dashboard offers no parent to this backup, so the agent takes a full.
export const fullBackupButtonAction = userAction
    .metadata({audit: {code: 6001, input: () => ({full: true}), target: {type: "database", id: (input) => input}}}).inputSchema(z.string()).action(async ({parsedInput}): Promise<ServerActionResult<Backup>> =>
    createWaitingBackup(parsedInput, true));

async function createWaitingBackup(parsedInput: string, fullRequested: boolean): Promise<ServerActionResult<Backup>> {
  try {
        await assertCanOperateDatabase(parsedInput);
  } catch {
        throw new ForbiddenError("Not authorized");
  }

  console.log("Creating backup for databaseId:", parsedInput);

  try {
        const database = await db.query.database.findFirst({
            where: eq(drizzleDb.schemas.database.id, parsedInput),
            columns: {methodConflict: true},
        });
        if (database?.methodConflict) {
            return {
                success: false,
                actionError: {
                    message: "Backups are suspended: databases.json announces a different backup method for this source.",
                    status: 409,
                    messageParams: {databaseId: parsedInput},
                },
            };
        }

        const activeBackup = await db.query.backup.findFirst({
            where: and(
                eq(drizzleDb.schemas.backup.databaseId, parsedInput),
                inArray(drizzleDb.schemas.backup.status, ["waiting", "ongoing"]),
            ),
            columns: {id: true},
        });
        if (activeBackup) {
            return {
                success: false,
                actionError: {
                    message: "A backup is already waiting or ongoing for this database",
                    status: 409,
                    messageParams: {databaseId: parsedInput},
                },
            };
        }

        const [createdBackup] = await db
            .insert(drizzleDb.schemas.backup)
            .values({
                databaseId: parsedInput,
                status: "waiting",
                fullRequested,
            })
            .returning();

        return {
            success: true,
            value: createdBackup,
            actionSuccess: {
                message: "Backup has been successfully created.",
                messageParams: {databaseId: parsedInput},
            },
        };
    } catch (error) {
        console.error("Error creating backup:", error);

        return {
            success: false,
            actionError: {
                message: "Failed to create backup.",
                status: 500,
                cause: error instanceof Error ? error.message : "Unknown error",
                messageParams: {databaseId: parsedInput},
            },
        };
    }
}
