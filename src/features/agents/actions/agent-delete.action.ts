"use server";

import {z} from "zod";
import {v4 as uuidv4} from "uuid";
import {ServerActionResult} from "@/types/action-type";
import {and, eq, inArray} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {Agent} from "@/db/schema/08_agent";
import {userAction} from "@/lib/safe-actions/actions";
import {assertCanManageOrganization} from "@/lib/acl/organization-guard";
import {zString} from "@/lib/zod";
import {withUpdatedAt} from "@/db/utils";

type DeleteAgentInput = {
    agentId: string;
};

class AgentNotFoundError extends Error {
    constructor(agentId: string) {
        super(`Agent not found or update failed: ${agentId}`);
        this.name = "AgentNotFoundError";
    }
}

const OPEN_JOB_STATUSES = ["waiting", "ongoing"] as const;

export async function deleteAgentService({agentId}: DeleteAgentInput): Promise<Agent> {
    const {database, organizationAgent, retentionPolicy, alertPolicy, storagePolicy, backup, restoration, agent} = drizzleDb.schemas;

    return db.transaction(async (tx) => {
        await tx.delete(organizationAgent).where(eq(organizationAgent.agentId, agentId));

        const detachedDatabases = await tx
            .update(database)
            .set(withUpdatedAt({
                projectId: null,
                backupPolicy: null,
                fullBackupCron: null,
                isWaitingForBackup: false,
                backupToRestore: null,
            }))
            .where(eq(database.agentId, agentId))
            .returning({id: database.id});
        const databaseIds = detachedDatabases.map((detachedDatabase) => detachedDatabase.id);

        if (databaseIds.length > 0) {
            await tx.delete(retentionPolicy).where(inArray(retentionPolicy.databaseId, databaseIds));
            await tx.delete(alertPolicy).where(inArray(alertPolicy.databaseId, databaseIds));
            await tx.delete(storagePolicy).where(inArray(storagePolicy.databaseId, databaseIds));
            await tx
                .update(backup)
                .set(withUpdatedAt({status: "failed"}))
                .where(and(inArray(backup.databaseId, databaseIds), inArray(backup.status, [...OPEN_JOB_STATUSES])));
            await tx
                .update(restoration)
                .set(withUpdatedAt({status: "failed"}))
                .where(and(inArray(restoration.databaseId, databaseIds), inArray(restoration.status, [...OPEN_JOB_STATUSES])));
        }

        const [deletedAgent] = await tx
            .update(agent)
            .set(withUpdatedAt({
                isArchived: true,
                slug: uuidv4(),
                deletedAt: new Date(),
            }))
            .where(eq(agent.id, agentId))
            .returning();

        if (!deletedAgent) {
            throw new AgentNotFoundError(agentId);
        }

        return deletedAgent;
    });
}

export const deleteAgentAction = userAction
    .metadata({audit: {code: 7003, target: {type: "agent", id: (input) => input?.agentId, organizationId: (input) => input?.organizationId}}})
    .inputSchema(
        z.object({
            agentId: zString(),
            organizationId: zString().optional(),
            organizationIds: z.array(zString()).optional(),
        })
    )
    .action(async ({parsedInput, ctx}): Promise<ServerActionResult<Agent>> => {
        const agent = await db.query.agent.findFirst({
            where: eq(drizzleDb.schemas.agent.id, parsedInput.agentId),
            columns: {organizationId: true},
        });
        await assertCanManageOrganization(ctx.user, agent?.organizationId);
        try {
            const deletedAgent = await deleteAgentService(parsedInput);

            return {
                success: true,
                value: deletedAgent,
                actionSuccess: {
                    message: "Agent has been successfully deleted.",
                    messageParams: {
                        agentId: parsedInput.agentId,
                    },
                },
            };
        } catch (error) {
            if (error instanceof AgentNotFoundError) {
                return {
                    success: false,
                    actionError: {
                        message: "Agent not found or update failed",
                        status: 404,
                        messageParams: {
                            agentId: parsedInput.agentId,
                        },
                    },
                };
            }

            return {
                success: false,
                actionError: {
                    message: "Failed to delete agent.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                    messageParams: {
                        agentId: parsedInput.agentId,
                    },
                },
            };
        }
    });