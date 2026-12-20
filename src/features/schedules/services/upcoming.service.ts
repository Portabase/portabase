import "server-only";
import {and, desc, eq, inArray, isNotNull, isNull, or, sql} from "drizzle-orm";
import {db} from "@/db";
import {backup, database} from "@/db/schema/07_database";
import {project} from "@/db/schema/06_project";
import {organization} from "@/db/schema/03_organization";
import {agent} from "@/db/schema/08_agent";
import {effectiveBackupCronOfRow} from "@/features/database/utils/policy-resolution";
import {nextRuns} from "@/features/database/utils/cron-schedule";
import {startsNewChain} from "@/features/database/utils/physical-chain";
import {DASHBOARD_THRESHOLDS, getAgentStatus} from "@/features/agents/utils/status/agent-status";
import {agentSupportsTimezone} from "@/features/agents/utils/version";
import type {UpcomingBackupRow} from "@/features/schedules/types";

export async function loadScheduledSources(organizationIds: string[] | null, agentIds?: string[]) {
    return db
        .select({
            databaseId: database.id,
            databaseName: database.name,
            dbms: database.dbms,
            backupEngine: database.backupEngine,
            backupPolicy: database.backupPolicy,
            backupPaused: database.backupPaused,
            methodConflict: database.methodConflict,
            fullBackupCron: database.fullBackupCron,
            configManaged: sql<boolean>`${database.config} IS NOT NULL`,
            fullEveryDaysOption: sql<string | null>`${database.config}->'options'->>'full_every_days'`,
            projectId: project.id,
            projectName: project.name,
            projectBackupPolicy: project.backupPolicy,
            organizationId: organization.id,
            organizationName: organization.name,
            agentId: agent.id,
            agentName: agent.name,
            agentVersion: agent.version,
            agentTimezone: agent.timezone,
            agentLastContact: agent.lastContact,
        })
        .from(database)
        .innerJoin(project, eq(project.id, database.projectId))
        .innerJoin(organization, eq(organization.id, project.organizationId))
        .innerJoin(agent, eq(agent.id, database.agentId))
        .where(and(
            isNull(database.deletedAt),
            isNull(project.deletedAt),
            isNull(agent.deletedAt),
            sql`${agent.isArchived} IS NOT TRUE`,
            or(isNotNull(database.backupPolicy), isNotNull(project.backupPolicy), eq(database.backupPaused, true)),
            organizationIds ? inArray(organization.id, organizationIds) : undefined,
            agentIds ? inArray(agent.id, agentIds) : undefined,
        ));
}

export async function lastFullBackupAt(databaseIds: string[]): Promise<Map<string, Date>> {
    if (databaseIds.length === 0) return new Map();
    const rows = await db
        .selectDistinctOn([backup.databaseId], {databaseId: backup.databaseId, createdAt: backup.createdAt})
        .from(backup)
        .where(and(
            inArray(backup.databaseId, databaseIds),
            isNull(backup.parentBackupId),
            isNull(backup.deletedAt),
            eq(backup.status, "success"),
            eq(backup.migrated, false),
        ))
        .orderBy(backup.databaseId, desc(backup.createdAt));
    return new Map(rows.map((row) => [row.databaseId, row.createdAt]));
}

export const fullEveryDaysOf = (source: Pick<ScheduledSource, "configManaged" | "fullEveryDaysOption">) =>
    source.configManaged ? Number(source.fullEveryDaysOption) || 7 : null;

export type ScheduledSource = Awaited<ReturnType<typeof loadScheduledSources>>[number];

export async function listUpcomingBackups(organizationIds: string[] | null, {withLastBackup = true}: {withLastBackup?: boolean} = {}): Promise<UpcomingBackupRow[]> {
    if (organizationIds?.length === 0) return [];

    const sources = await loadScheduledSources(organizationIds);
    if (sources.length === 0) return [];

    const [lastBackups, lastFullByDatabase] = await Promise.all([
        !withLastBackup
            ? []
            : db
                .selectDistinctOn([backup.databaseId], {databaseId: backup.databaseId, status: backup.status, createdAt: backup.createdAt, durationMs: backup.durationMs})
                .from(backup)
                .where(inArray(backup.databaseId, sources.map((source) => source.databaseId)))
                .orderBy(backup.databaseId, desc(backup.createdAt)),
        lastFullBackupAt(sources.filter((source) => source.backupEngine === "physical").map((source) => source.databaseId)),
    ]);
    const lastBackupByDatabase = new Map(lastBackups.map((row) => [row.databaseId, row]));

    const now = new Date();
    const rows = sources.map((source): UpcomingBackupRow => {
        const schedule = effectiveBackupCronOfRow(source);
        const nextRun = schedule.cron ? nextRuns(schedule.cron, now, 1, 400, source.agentTimezone ?? "UTC")[0] : undefined;
        const lastFullAt = lastFullByDatabase.get(source.databaseId);
        const fullEveryDays = fullEveryDaysOf(source);
        const lastBackup = lastBackupByDatabase.get(source.databaseId);
        return {
            id: source.databaseId,
            databaseId: source.databaseId,
            databaseName: source.databaseName,
            dbms: source.dbms,
            backupEngine: source.backupEngine,
            projectId: source.projectId,
            projectName: source.projectName,
            organizationId: source.organizationId,
            organizationName: source.organizationName,
            agentId: source.agentId,
            agentName: source.agentName,
            agentOnline: getAgentStatus(source.agentLastContact, DASHBOARD_THRESHOLDS) !== "offline",
            agentTimezone: source.agentTimezone,
            timezoneHint: source.agentTimezone ? null : agentSupportsTimezone(source.agentVersion) ? "set_tz" : "update_agent",
            cron: schedule.cron ?? source.backupPolicy ?? source.projectBackupPolicy,
            fullBackupCron: source.fullBackupCron,
            fullEveryDays,
            inherited: schedule.inherited,
            state: schedule.state,
            nextRunAt: nextRun?.toISOString() ?? null,
            nextRunIsFull: Boolean(
                nextRun && source.backupEngine === "physical"
                && startsNewChain(nextRun, {chainStart: lastFullAt ?? null, previous: lastFullAt ?? now, fullCron: source.fullBackupCron, fullEveryDays}),
            ),
            lastBackup: lastBackup
                ? {status: lastBackup.status, createdAt: lastBackup.createdAt.toISOString(), durationMs: lastBackup.durationMs}
                : null,
        };
    });

    return rows.sort((first, second) => {
        if (first.nextRunAt === second.nextRunAt) return first.databaseName.localeCompare(second.databaseName);
        if (first.nextRunAt === null) return 1;
        if (second.nextRunAt === null) return -1;
        return first.nextRunAt.localeCompare(second.nextRunAt);
    });
}
