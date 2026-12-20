"use server";

import {z} from "zod";
import {and, eq, isNull} from "drizzle-orm";
import {db} from "@/db";
import {database} from "@/db/schema/07_database";
import {project} from "@/db/schema/06_project";
import {agent} from "@/db/schema/08_agent";
import {ActionError, ForbiddenError, userAction} from "@/lib/safe-actions/actions";
import {assertCanManagePolicyScope} from "@/features/database/utils/database-acl";
import {effectiveBackupCronOfRow} from "@/features/database/utils/policy-resolution";
import {cronAt, movableTime} from "@/features/schedules/utils/timeline-layout";

const SCHEDULE_CHANGED = "The schedule changed since the timeline loaded. Refresh and try again.";

export const moveBackupScheduleAction = userAction
    .metadata({
        audit: {
            code: 5010,
            input: (input) => ({expectedCron: input?.expectedCron, hour: input?.hour, minute: input?.minute}),
            target: {type: "database", id: (input) => input?.databaseId},
        },
    })
    .inputSchema(z.object({
        databaseId: z.string().uuid(),
        expectedCron: z.string(),
        hour: z.number().int().min(0).max(23),
        minute: z.number().int().min(0).max(59),
    }))
    .action(async ({parsedInput}) => {
        await assertCanManagePolicyScope({type: "database", id: parsedInput.databaseId}).catch(() => {
            throw new ForbiddenError("Not authorized");
        });
        const [current] = await db
            .select({
                backupPolicy: database.backupPolicy,
                backupPaused: database.backupPaused,
                methodConflict: database.methodConflict,
                backupEngine: database.backupEngine,
                projectBackupPolicy: project.backupPolicy,
                agentVersion: agent.version,
            })
            .from(database)
            .innerJoin(project, eq(project.id, database.projectId))
            .leftJoin(agent, eq(agent.id, database.agentId))
            .where(eq(database.id, parsedInput.databaseId));
        if (!current) throw new ActionError("Database not found.");
        if (current.backupEngine === "physical") {
            throw new ActionError("Physical backups are not moved from the timeline: edit the schedule to keep full backups in step.");
        }
        const {cron} = effectiveBackupCronOfRow(current);
        if (cron !== parsedInput.expectedCron) throw new ActionError(SCHEDULE_CHANGED);
        const time = movableTime(cron);
        if (!time) throw new ActionError("Only schedules at a fixed time of day can be moved.");
        const movedCron = cronAt(time.dayOfWeek, parsedInput.hour, parsedInput.minute);
        const [updated] = await db
            .update(database)
            .set({backupPolicy: movedCron})
            .where(and(
                eq(database.id, parsedInput.databaseId),
                current.backupPolicy === null ? isNull(database.backupPolicy) : eq(database.backupPolicy, current.backupPolicy),
            ))
            .returning({id: database.id});
        if (!updated) throw new ActionError(SCHEDULE_CHANGED);
        return {data: {cron: movedCron}};
    });
