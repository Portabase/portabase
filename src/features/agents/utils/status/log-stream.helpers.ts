import {and, eq, inArray, sql} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {db as dbClient, type Transaction} from "@/db";
import {withUpdatedAt} from "@/db/utils";
import {logger} from "@/lib/logger";
import type {databaseAgent, PingLogStream} from "@/features/agents/types";
import type {DatabaseWith} from "@/db/schema/07_database";
import {agentSupportsLogStream} from "@/features/agents/utils/version";
import {sendNotificationsBackupRestore} from "@/features/notifications/utils/notifications.helpers";
import type {PostgresqlClusterOptions} from "@/features/database/schemas/database-config.schema";
import {nextLogStreamAction} from "./log-stream-action";

const log = logger.child({module: "api/agent/status/log-stream"});
const {logStream, backup, jobLog} = drizzleDb.schemas;

type DatabaseRef = { id: string; config: Record<string, unknown> | null; methodConflict: string | null; backupEngine: string };
export type StoredLogStream = typeof logStream.$inferSelect;
export type LogStreamNotifier = (databaseId: string, reason: string) => Promise<void>;

function isPitrOn(database: DatabaseRef, pitrFromAgent: boolean | undefined) {
    if (database.config == null) return pitrFromAgent === true;
    const options = database.config.options as PostgresqlClusterOptions | undefined;
    return options?.pitr === true && database.backupEngine === "physical";
}

export async function loadLogStreams(
    agentId: string,
    agentVersion: string | undefined,
    pings: Pick<databaseAgent, "pitr" | "logStream">[],
) {
    if (!agentSupportsLogStream(agentVersion)) return null;
    const rows = new Map<string, StoredLogStream>();
    const reported = pings.some((ping) => ping.pitr === true || ping.logStream != null);
    if (!reported && !(await hasPitrSource(agentId))) return rows;
    const found = await dbClient
        .select()
        .from(logStream)
        .where(inArray(logStream.databaseId, sql`(select id from databases where agent_id = ${agentId})`));
    for (const row of found) rows.set(row.databaseId, row);
    return rows;
}

async function hasPitrSource(agentId: string) {
    const result = await dbClient.execute(sql`select exists (
        select 1 from databases
        where agent_id = ${agentId}
          and (config -> 'options' ->> 'pitr' = 'true' or exists (select 1 from log_streams where log_streams.database_id = databases.id))
    ) as "found"`);
    return (result.rows[0] as { found: boolean }).found;
}

export async function findAlertTarget(databaseId: string) {
    const databaseWithPolicies = await dbClient.query.database.findFirst({
        where: eq(drizzleDb.schemas.database.id, databaseId),
        with: {alertPolicies: true, project: {with: {alertPolicies: true}}},
    });
    return databaseWithPolicies as DatabaseWith | undefined;
}

async function notifyBackupError(databaseId: string, reason: string) {
    const target = await findAlertTarget(databaseId);
    if (target) {
        await sendNotificationsBackupRestore(target, "error_backup", {
            message: `Point-in-time recovery for ${target.name}: ${reason}`,
        });
    }
}

export async function syncLogStream(
    database: DatabaseRef,
    report: PingLogStream | undefined,
    pitrFromAgent: boolean | undefined,
    stored: StoredLogStream | undefined,
    notify: LogStreamNotifier = notifyBackupError,
): Promise<StoredLogStream | undefined> {
    if (!isPitrOn(database, pitrFromAgent)) {
        if (!stored) return stored;
        if (report?.state === "stopped") {
            await dbClient.delete(logStream).where(eq(logStream.databaseId, database.id));
            return undefined;
        }
        if (report?.error == null || report.error === stored.lastError) return stored;
        const [saved] = await dbClient
            .update(logStream)
            .set(withUpdatedAt({lastError: report.error, lastErrorAt: new Date()}))
            .where(eq(logStream.databaseId, database.id))
            .returning();
        return saved;
    }

    if (!report) {
        if (stored) return stored;
        const [inserted] = await dbClient.insert(logStream).values({databaseId: database.id}).onConflictDoNothing().returning();
        return inserted;
    }

    const now = new Date();
    const newGap = report.gap != null && (stored?.gap?.from !== report.gap.from || stored?.gap?.to !== report.gap.to);
    const becameBroken = report.state === "broken" && stored?.state !== "broken";
    const lineageChanged = report.lineage != null && stored?.reportedLineage != null && report.lineage !== stored.reportedLineage;
    const errorChanged = report.error != null && report.error !== stored?.lastError;
    const lineageStored = report.lineage != null && report.lineage !== stored?.reportedLineage;

    if (stored && stored.state === report.state && !newGap && !errorChanged && !lineageStored) return stored;

    const changes = {
        state: report.state,
        ...(errorChanged && {lastError: report.error, lastErrorAt: now}),
        ...(newGap && report.gap && {gap: {from: report.gap.from, to: report.gap.to, at: now.toISOString()}}),
        ...(report.lineage != null && {reportedLineage: report.lineage}),
    };
    const saved = await dbClient.transaction(async (tx) => {
        const [row] = stored
            ? await tx
                .update(logStream)
                .set(withUpdatedAt(changes))
                .where(and(
                    eq(logStream.databaseId, database.id),
                    eq(logStream.state, stored.state),
                    sql`${logStream.gap} is not distinct from ${stored.gap ? JSON.stringify(stored.gap) : null}::jsonb`,
                    sql`${logStream.reportedLineage} is not distinct from ${stored.reportedLineage}`,
                ))
                .returning()
            : await tx.insert(logStream).values({databaseId: database.id, ...changes}).onConflictDoNothing().returning();
        if (row && newGap && report.gap) await requestBackup(tx, database.id, `Backup requested after a WAL gap (${report.gap.from} to ${report.gap.to})`);
        if (row && lineageChanged) await requestBackup(tx, database.id, `Backup requested after a lineage change (${stored?.reportedLineage} to ${report.lineage})`);
        return row;
    });
    if (!saved) {
        const [current] = await dbClient.select().from(logStream).where(eq(logStream.databaseId, database.id));
        return current;
    }

    if (becameBroken || newGap || lineageChanged) {
        const reason = becameBroken
            ? `WAL streaming is broken${report.error ? `: ${report.error}` : ""}`
            : newGap && report.gap
                ? `WAL gap recorded (${report.gap.from} to ${report.gap.to})`
                : `WAL lineage changed (${stored?.reportedLineage} to ${report.lineage})`;
        log.warn({name: "syncLogStream", databaseId: database.id}, reason);
        try {
            await notify(database.id, reason);
        } catch (error) {
            log.error({error, name: "syncLogStream"}, "Failed to send the log stream notification");
        }
    }
    return saved;
}

async function requestBackup(tx: Transaction, databaseId: string, message: string) {
    const [active] = await tx
        .select({id: backup.id})
        .from(backup)
        .where(and(eq(backup.databaseId, databaseId), inArray(backup.status, ["waiting", "ongoing"])))
        .limit(1);
    if (active) return;

    const [created] = await tx
        .insert(backup)
        .values({databaseId, status: "waiting", fullRequested: false})
        .returning({id: backup.id});
    await tx.insert(jobLog).values({
        backupId: created.id,
        restorationId: null,
        loggedAt: new Date(),
        entryType: "log",
        level: "info",
        message,
        command: null,
        output: null,
        exitCode: null,
        durationMs: null,
    });
}

export function logStreamAction(
    database: DatabaseRef,
    agentVersion: string | undefined,
    pitrFromAgent: boolean | undefined,
    stored: StoredLogStream | undefined,
) {
    const action = nextLogStreamAction({
        pitr: isPitrOn(database, pitrFromAgent),
        hasRow: stored != null,
        methodConflict: database.methodConflict != null,
        agentOk: agentSupportsLogStream(agentVersion),
    });
    if (!action) return undefined;
    const cursor = stored?.cursorPosition != null && stored.cursorLineage != null
        ? {
            position: stored.cursorPosition,
            lineage: stored.cursorLineage,
            coveredUntil: stored.cursorCoveredUntil?.toISOString(),
            tailHash: stored.cursorTailHash ?? undefined,
        }
        : null;
    return {action, cursor};
}
