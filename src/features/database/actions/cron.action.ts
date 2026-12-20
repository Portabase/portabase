"use server";

import {z} from "zod";
import {db} from "@/db";
import {and, eq, isNull} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {ActionError, userAction, ForbiddenError} from "@/lib/safe-actions/actions";
import {PolicyScopeSchema} from "@/features/database/schemas/policy-scope.schema";
import {assertCanManagePolicyScope, assertCanReadDatabase} from "@/features/database/utils/database-acl";
import {currentChain, setFullBackupCron} from "@/features/database/services/physical-chain.service";
import {parseCron} from "@/features/database/utils/cron-schedule";

const backupScheduleInput = z.string().trim().refine((value) => value === "" || parseCron(value) !== null, {message: "Invalid cron expression"});

export async function updateBackupPolicyService(
    scope: {type: "database" | "project"; id: string},
    backupPolicy: string
) {
    const cronPolicy = backupPolicy === "" ? null : backupPolicy;

    if (scope.type === "database") {
        const [updated] = await db
            .update(drizzleDb.schemas.database)
            .set({backupPolicy: cronPolicy})
            .where(eq(drizzleDb.schemas.database.id, scope.id))
            .returning()
            .execute();
        if (cronPolicy == null) {
            await db.delete(drizzleDb.schemas.retentionPolicy)
                .where(and(
                    eq(drizzleDb.schemas.retentionPolicy.databaseId, scope.id),
                    isNull(drizzleDb.schemas.retentionPolicy.projectId),
                )).execute();
        }
        return updated;
    }

    const [updated] = await db
        .update(drizzleDb.schemas.project)
        .set({backupPolicy: cronPolicy})
        .where(eq(drizzleDb.schemas.project.id, scope.id))
        .returning()
        .execute();
    if (cronPolicy == null) {
        await db.delete(drizzleDb.schemas.retentionPolicy)
            .where(and(
                eq(drizzleDb.schemas.retentionPolicy.projectId, scope.id),
                isNull(drizzleDb.schemas.retentionPolicy.databaseId),
            )).execute();
    }
    return updated;
}

export const updateBackupPolicyAction = userAction
    .metadata({audit: {code: 5010, input: (input) => ({backupPolicy: input?.backupPolicy}), target: {type: (input) => input?.scope?.type, id: (input) => input?.scope?.id}}})
    .inputSchema(z.object({scope: PolicyScopeSchema, backupPolicy: backupScheduleInput}))
    .action(async ({parsedInput}) => {
        await assertCanManagePolicyScope(parsedInput.scope).catch(() => {
            throw new ForbiddenError("Not authorized");
        });
        const updated = await updateBackupPolicyService(parsedInput.scope, parsedInput.backupPolicy);
        return {data: updated};
    });

export const updateFullBackupCronAction = userAction
    .metadata({audit: {code: 5010, input: (input) => ({fullBackupCron: input?.cron}), target: {type: "database", id: (input) => input?.databaseId}}})
    .inputSchema(z.object({databaseId: z.string().uuid(), cron: z.string()}))
    .action(async ({parsedInput}) => {
        // An empty value turns the schedule off: fulls then only start on chain age (full_every_days).
        await assertCanManagePolicyScope({type: "database", id: parsedInput.databaseId}).catch(() => {
            throw new ForbiddenError("Not authorized");
        });
        const result = await setFullBackupCron(parsedInput.databaseId, parsedInput.cron);
        if (!result.ok) throw new ActionError(result.error);
        return {data: result.database};
    });

export const fetchChainStartAction = userAction
    .metadata({audit: false})
    .inputSchema(z.string().uuid())
    .action(async ({parsedInput: databaseId}) => {
        await assertCanReadDatabase(databaseId).catch(() => {
            throw new ForbiddenError("Not authorized");
        });
        const chain = await currentChain(databaseId);
        return {chainStartedAt: chain?.chainStartedAt ?? null};
    });
