import "server-only";
import {eq} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";

export async function setBackupPaused(databaseId: string, paused: boolean) {
    const [updated] = await db
        .update(drizzleDb.schemas.database)
        .set({backupPaused: paused})
        .where(eq(drizzleDb.schemas.database.id, databaseId))
        .returning();
    return updated;
}
