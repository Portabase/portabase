import {and, eq, inArray} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {db as dbClient} from "@/db";
import {withUpdatedAt} from "@/db/utils";
import {logger} from "@/lib/logger";
import type {PingLogStream} from "@/features/agents/types";
import type {DatabaseWith} from "@/db/schema/07_database";
import {agentSupportsLogStream} from "@/features/agents/utils/version";
import {sendNotificationsBackupRestore} from "@/features/notifications/utils/notifications.helpers";
import {nextLogStreamAction} from "./log-stream-action";

const log = logger.child({module: "api/agent/status/log-stream"});
const {logStream, backup, jobLog} = drizzleDb.schemas;

type DatabaseRef = { id: string; config: Record<string, unknown> | null; methodConflict: string | null };

const notifiedLineage = new Map<string, string>();

function isPitrOn(database: DatabaseRef, pitrFromAgent: boolean | undefined) {
    if (database.config == null) return pitrFromAgent === true;
    const options = database.config.options as Record<string, unknown> | undefined;
    return options?.pitr === true && options?.method === "physical";
}

export async function syncLogStream(database: DatabaseRef, report: PingLogStream | undefined, pitrFromAgent: boolean | undefined) {
    const [stored] = await dbClient.select().from(logStream).where(eq(logStream.databaseId, database.id));
    const pitr = isPitrOn(database, pitrFromAgent);

    if (!pitr) {
        if (stored && report?.state === "stopped") {
            await dbClient.delete(logStream).where(eq(logStream.databaseId, database.id));
        }
        return;
    }

    if (!report) {
        if (!stored) await dbClient.insert(logStream).values({databaseId: database.id}).onConflictDoNothing();
        return;
    }

    const now = new Date();
    const newGap = report.gap != null && (stored?.gap?.from !== report.gap.from || stored?.gap?.to !== report.gap.to);
    const becameBroken = report.state === "broken" && stored?.state !== "broken";
    const lineageChanged = report.lineage != null && stored?.cursorLineage != null && report.lineage !== stored.cursorLineage
        && notifiedLineage.get(database.id) !== report.lineage;

    const changes = {
        state: report.state,
        ...(report.error != null && {lastError: report.error, lastErrorAt: now}),
        ...(newGap && report.gap && {gap: {from: report.gap.from, to: report.gap.to, at: now.toISOString()}}),
    };
    await dbClient
        .insert(logStream)
        .values({databaseId: database.id, ...changes})
        .onConflictDoUpdate({target: logStream.databaseId, set: withUpdatedAt(changes)});

    if (!becameBroken && !newGap && !lineageChanged) return;

    if (lineageChanged && report.lineage) notifiedLineage.set(database.id, report.lineage);
    const reason = becameBroken
        ? `WAL streaming is broken${report.error ? `: ${report.error}` : ""}`
        : newGap && report.gap
            ? `WAL gap recorded (${report.gap.from} to ${report.gap.to})`
            : `WAL lineage changed (${stored?.cursorLineage} to ${report.lineage})`;
    log.warn({name: "syncLogStream", databaseId: database.id}, reason);

    if (newGap && report.gap) await requestGapBackup(database.id, report.gap);

    try {
        const databaseWithPolicies = await dbClient.query.database.findFirst({
            where: eq(drizzleDb.schemas.database.id, database.id),
            with: {alertPolicies: true, project: {with: {alertPolicies: true}}},
        });
        if (databaseWithPolicies) await sendNotificationsBackupRestore(databaseWithPolicies as DatabaseWith, "error_backup");
    } catch (error) {
        log.error({error, name: "syncLogStream"}, "Failed to send the log stream notification");
    }
}

async function requestGapBackup(databaseId: string, gap: { from: string; to: string }) {
    const active = await dbClient.query.backup.findFirst({
        where: and(eq(backup.databaseId, databaseId), inArray(backup.status, ["waiting", "ongoing"])),
        columns: {id: true},
    });
    if (active) return;

    const [created] = await dbClient
        .insert(backup)
        .values({databaseId, status: "waiting", fullRequested: false})
        .returning({id: backup.id});
    await dbClient.insert(jobLog).values({
        backupId: created.id,
        restorationId: null,
        loggedAt: new Date(),
        entryType: "log",
        level: "info",
        message: `Backup requested after a WAL gap (${gap.from} to ${gap.to})`,
        command: null,
        output: null,
        exitCode: null,
        durationMs: null,
    });
}

export async function logStreamAction(
    database: DatabaseRef,
    agentVersion: string | undefined,
    pitrFromAgent: boolean | undefined,
) {
    const [stored] = await dbClient.select().from(logStream).where(eq(logStream.databaseId, database.id));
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
        }
        : null;
    return {action, cursor};
}
