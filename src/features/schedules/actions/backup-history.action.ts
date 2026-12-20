"use server";

import {and, count, eq, gte, ilike, inArray, isNull, lt, or, sql, type SQL} from "drizzle-orm";
import {unionAll, type PgColumn} from "drizzle-orm/pg-core";
import {db} from "@/db";
import {filterCondition} from "@/db/utils";
import {backup, database, restoration} from "@/db/schema/07_database";
import {project} from "@/db/schema/06_project";
import {organization} from "@/db/schema/03_organization";
import {agent} from "@/db/schema/08_agent";
import {jobLog} from "@/db/schema/17_job-log";
import {userAction} from "@/lib/safe-actions/actions";
import {assertScheduleScope, scopeOrganizationIds} from "@/features/schedules/services/schedule-scope";
import {FetchBackupHistorySchema, JOB_KINDS} from "@/features/schedules/actions/schedules.schema";

export type JobKind = (typeof JOB_KINDS)[number];

export type BackupHistoryRow = {
    id: string;
    kind: JobKind;
    status: string;
    createdAt: Date;
    durationMs: number | null;
    fileSize: number | null;
    databaseId: string;
    databaseName: string;
    projectId: string;
    projectName: string;
    organizationId: string;
    organizationName: string;
    agentName: string | null;
    hasLogs: boolean;
};

function includedKinds(kinds: readonly JobKind[] | undefined, operator: "is" | "is_not" | undefined): JobKind[] {
    if (!kinds || kinds.length === 0) return [...JOB_KINDS];
    return JOB_KINDS.filter((kind) => (operator === "is_not" ? !kinds.includes(kind) : kinds.includes(kind)));
}

export const fetchBackupHistoryAction = userAction
    .metadata({audit: false})
    .inputSchema(FetchBackupHistorySchema)
    .action(async ({parsedInput, ctx}) => {
        await assertScheduleScope(ctx.user, parsedInput.scope);
        const {page, pageSize, status, statusOperator, search, from, to} = parsedInput;
        const organizationIds = await scopeOrganizationIds(parsedInput.scope);
        const kinds = includedKinds(parsedInput.kind, parsedInput.kindOperator);
        if (kinds.length === 0 || organizationIds?.length === 0) {
            return {data: [] as BackupHistoryRow[], meta: {total: 0, page, pageSize, totalPages: 0}};
        }

        const searchPattern = search?.trim() ? `%${search.trim()}%` : null;
        const jobConditions = (job: {status: PgColumn; createdAt: PgColumn}): SQL | undefined => and(
            isNull(database.deletedAt),
            isNull(project.deletedAt),
            organizationIds ? inArray(project.organizationId, organizationIds) : undefined,
            filterCondition(job.status, status, statusOperator),
            searchPattern ? or(ilike(database.name, searchPattern), ilike(project.name, searchPattern)) : undefined,
            from ? gte(job.createdAt, new Date(from)) : undefined,
            to ? lt(job.createdAt, new Date(to)) : undefined,
        );
        const sharedFields = {
            databaseId: database.id,
            databaseName: database.name,
            projectId: project.id,
            projectName: project.name,
            organizationId: organization.id,
            organizationName: organization.name,
            agentName: agent.name,
        };
        const backups = db
            .select({
                id: sql<string>`"backups"."id"`.as("job_id"),
                kind: sql<JobKind>`'backup'`.as("kind"),
                status: backup.status,
                createdAt: backup.createdAt,
                durationMs: backup.durationMs,
                fileSize: backup.fileSize,
                ...sharedFields,
            })
            .from(backup)
            .innerJoin(database, eq(database.id, backup.databaseId))
            .innerJoin(project, eq(project.id, database.projectId))
            .innerJoin(organization, eq(organization.id, project.organizationId))
            .leftJoin(agent, eq(agent.id, database.agentId))
            .where(jobConditions(backup));
        const restorations = db
            .select({
                id: sql<string>`"restorations"."id"`.as("job_id"),
                kind: sql<JobKind>`'restore'`.as("kind"),
                status: restoration.status,
                createdAt: restoration.createdAt,
                durationMs: restoration.durationMs,
                fileSize: sql<number | null>`null::bigint`.as("file_size"),
                ...sharedFields,
            })
            .from(restoration)
            .innerJoin(database, eq(database.id, restoration.databaseId))
            .innerJoin(project, eq(project.id, database.projectId))
            .innerJoin(organization, eq(organization.id, project.organizationId))
            .leftJoin(agent, eq(agent.id, database.agentId))
            .where(jobConditions(restoration));
        const countOf = (kind: JobKind) => {
            const job = kind === "backup" ? backup : restoration;
            return db.select({total: count()})
                .from(job)
                .innerJoin(database, eq(database.id, job.databaseId))
                .innerJoin(project, eq(project.id, database.projectId))
                .where(jobConditions(job))
                .then(([row]) => row.total);
        };

        const selected = kinds.length === 2 ? unionAll(backups, restorations) : kinds[0] === "backup" ? backups : restorations;
        const [rows, totals] = await Promise.all([
            selected.orderBy(sql`"created_at" desc`, sql`"job_id" desc`).limit(pageSize).offset((page - 1) * pageSize),
            Promise.all(kinds.map(countOf)),
        ]);
        const total = totals.reduce((sum, value) => sum + value, 0);

        const backupIds = rows.filter((row) => row.kind === "backup").map((row) => row.id);
        const restorationIds = rows.filter((row) => row.kind === "restore").map((row) => row.id);
        const logged = rows.length === 0 ? [] : await db
            .selectDistinct({backupId: jobLog.backupId, restorationId: jobLog.restorationId})
            .from(jobLog)
            .where(or(
                backupIds.length ? inArray(jobLog.backupId, backupIds) : undefined,
                restorationIds.length ? inArray(jobLog.restorationId, restorationIds) : undefined,
            ));
        const loggedIds = new Set(logged.flatMap((row) => [row.backupId, row.restorationId]).filter(Boolean));

        return {
            data: rows.map((row) => ({...row, hasLogs: loggedIds.has(row.id)})) satisfies BackupHistoryRow[],
            meta: {total, page, pageSize, totalPages: Math.ceil(total / pageSize)},
        };
    });
