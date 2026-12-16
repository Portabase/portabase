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
    organizationId?: string;
    agentId: string;
    organizationIds?: string[];
};

class AgentNotFoundError extends Error {
    constructor(agentId: string) {
        super(`Agent not found or update failed: ${agentId}`);
        this.name = "AgentNotFoundError";
    }
}

export async function deleteAgentService(input: DeleteAgentInput): Promise<Agent> {
    const {agentId, organizationId} = input;

    const uuid = uuidv4();

    if (organizationId) {
        await db
            .delete(drizzleDb.schemas.organizationAgent)
            .where(
                and(
                    eq(drizzleDb.schemas.organizationAgent.organizationId, organizationId),
                    eq(drizzleDb.schemas.organizationAgent.agentId, agentId)
                )
            );
    }

    const databases = await db.query.database.findMany({
        where: (database, {eq}) => eq(database.agentId, agentId),
        columns: {
            id: true,
        },
    });

    const databaseIds = databases.map((database) => database.id);

    if (databaseIds.length > 0) {
        await db
            .update(drizzleDb.schemas.database)
            .set(
                withUpdatedAt({
                    backupPolicy: null,
                    projectId: null,
                })
            )
            .where(eq(drizzleDb.schemas.database.agentId, agentId))
            .execute();

        await db
            .delete(drizzleDb.schemas.retentionPolicy)
            .where(
                inArray(
                    drizzleDb.schemas.retentionPolicy.databaseId,
                    databaseIds
                )
            )
            .execute();

        await db
            .delete(drizzleDb.schemas.alertPolicy)
            .where(
                inArray(
                    drizzleDb.schemas.alertPolicy.databaseId,
                    databaseIds
                )
            )
            .execute();

        await db
            .delete(drizzleDb.schemas.storagePolicy)
            .where(
                inArray(
                    drizzleDb.schemas.storagePolicy.databaseId,
                    databaseIds
                )
            )
            .execute();
    }

    const [updatedAgent] = await db
        .update(drizzleDb.schemas.agent)
        .set(
            withUpdatedAt({
                isArchived: true,
                slug: uuid,
                deletedAt: new Date(),
            })
        )
        .where(eq(drizzleDb.schemas.agent.id, agentId))
        .returning();

    if (!updatedAgent) {
        throw new AgentNotFoundError(agentId);
    }

    return updatedAgent;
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