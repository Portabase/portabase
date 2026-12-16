"use server";

import {and, eq, not} from "drizzle-orm";
import {z} from "zod";
import * as drizzleDb from "@/db";
import {db} from "@/db";
import {channelStretches} from "@/features/database/services/log-archive.service";
import {supportsPointInTime} from "@/features/database/utils/backup-method";
import {restorableUntil} from "@/features/database/utils/log-window";
import {getOrganization} from "@/lib/auth/auth";
import {ActionError, userAction} from "@/lib/safe-actions/actions";

async function sourceRestorableUntil(databaseId: string) {
    const stretchesByChannel = await channelStretches(databaseId);
    return [...stretchesByChannel.values()]
        .map(({stretches}) => restorableUntil(stretches))
        .reduce<Date | null>((latest, until) => (until && (latest === null || until > latest) ? until : latest), null);
}

export const getProjectRestorableTimesAction = userAction
    .metadata({audit: false})
    .inputSchema(z.object({projectId: z.uuid()}))
    .action(async ({parsedInput}) => {
        const organization = await getOrganization({});
        if (!organization) throw new ActionError("No active organization.");

        const project = await db.query.project.findFirst({
            where: and(
                eq(drizzleDb.schemas.project.id, parsedInput.projectId),
                eq(drizzleDb.schemas.project.organizationId, organization.id),
                not(eq(drizzleDb.schemas.project.isArchived, true)),
            ),
            columns: {id: true},
            with: {databases: {columns: {id: true, dbms: true, backupEngine: true, deletedAt: true}}},
        });
        if (!project) throw new ActionError("Project not found.");

        const pitrSources = project.databases.filter((source) => source.deletedAt === null && supportsPointInTime(source));
        const times = await Promise.all(
            pitrSources.map(async (source) => [source.id, (await sourceRestorableUntil(source.id))?.toISOString() ?? null] as const),
        );
        return Object.fromEntries(times) as Record<string, string | null>;
    });
