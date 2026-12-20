"use server"
import {systemAdminAction} from "@/lib/safe-actions/actions";
import {z} from "zod";
import {ServerActionResult} from "@/types/action-type";
import {db, type Transaction} from "@/db";
import {and, eq, inArray, isNull} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {AgentWith} from "@/db/schema/08_agent";
import {withUpdatedAt} from "@/db/utils";

class AgentNotFoundError extends Error {
    constructor(agentId: string) {
        super(`Agent not found: ${agentId}`);
        this.name = "AgentNotFoundError";
    }
}

class AgentNotSharableError extends Error {
    constructor() {
        super("Only system agents can be linked to several organizations.");
        this.name = "AgentNotSharableError";
    }
}

export async function attachAgentToOrganizationsService(
    agentId: string,
    organizationIds: string[]
): Promise<void> {
    for (const organizationId of organizationIds) {
        await db.insert(drizzleDb.schemas.organizationAgent).values({
            organizationId,
            agentId,
        });
    }
}

export async function detachAgentFromOrganizationsService(
    agentId: string,
    organizationIds: string[],
    client: Transaction | typeof db = db,
): Promise<void> {
    if (organizationIds.length === 0) return;

    await client
        .delete(drizzleDb.schemas.organizationAgent)
        .where(and(
            inArray(drizzleDb.schemas.organizationAgent.organizationId, organizationIds),
            eq(drizzleDb.schemas.organizationAgent.agentId, agentId)
        ))
        .execute();

    const organizationsToRemoveDetails = await client.query.organization.findMany({
        where: inArray(drizzleDb.schemas.organization.id, organizationIds),
        with: {
            projects: true
        }
    });

    const projectIds = organizationsToRemoveDetails.flatMap(org =>
        org.projects.map(project => project.id)
    );

    if (projectIds.length > 0) {
        const databases = await client.query.database.findMany({
            where: (database, { inArray, and, eq, isNull }) => and(
                eq(database.agentId, agentId),
                inArray(database.projectId, projectIds),
                isNull(database.deletedAt)
            ),
            columns: { id: true }
        });

        const databaseIds = databases.map(d => d.id);

        if (databaseIds.length > 0) {
            await client
                .update(drizzleDb.schemas.database)
                .set(withUpdatedAt({
                    backupPolicy: null,
                    fullBackupCron: null,
                    projectId: null
                }))
                .where(inArray(drizzleDb.schemas.database.id, databaseIds))
                .execute();

            await client.delete(drizzleDb.schemas.retentionPolicy)
                .where(inArray(drizzleDb.schemas.retentionPolicy.databaseId, databaseIds))
                .execute();

            await client.delete(drizzleDb.schemas.alertPolicy)
                .where(inArray(drizzleDb.schemas.alertPolicy.databaseId, databaseIds))
                .execute();

            await client.delete(drizzleDb.schemas.storagePolicy)
                .where(inArray(drizzleDb.schemas.storagePolicy.databaseId, databaseIds))
                .execute();
        }
    }
}

export async function updateAgentOrganizationsService(
    agentId: string,
    organizationIds: string[]
): Promise<void> {
    const agent = await db.query.agent.findFirst({
        where: eq(drizzleDb.schemas.agent.id, agentId),
        with: {
            organizations: true,
            databases: {
                where: isNull(drizzleDb.schemas.database.deletedAt),
            },
        }
    }) as AgentWith;

    if (!agent) {
        throw new AgentNotFoundError(agentId);
    }
    if (agent.organizationId) {
        throw new AgentNotSharableError();
    }

    const existingItemIds = agent.organizations.map((organization) => organization.organizationId);

    const organizationsToAdd = organizationIds.filter((id) => !existingItemIds.includes(id));
    const organizationsToRemove = existingItemIds.filter((id) => !organizationIds.includes(id));

    if (organizationsToAdd.length > 0) {
        await attachAgentToOrganizationsService(agentId, organizationsToAdd);
    }
    if (organizationsToRemove.length > 0) {
        await detachAgentFromOrganizationsService(agentId, organizationsToRemove);
    }
}

// Sharing an agent with organizations is only offered on the (admin) agent page.
export const updateAgentOrganizationsAction = systemAdminAction
    .metadata({audit: {code: 7005, input: (input) => ({organizationIds: input?.data}), target: {type: "agent", id: (input) => input?.id}}})
    .inputSchema(
        z.object({
            data: z.array(z.string()),
            id: z.string(),
        })
    )
    .action(async ({parsedInput}): Promise<ServerActionResult<null>> => {
        try {
            await updateAgentOrganizationsService(parsedInput.id, parsedInput.data);

            return {
                success: true,
                value: null,
                actionSuccess: {
                    message: "Agent organizations has been successfully updated.",
                    messageParams: {agentId: parsedInput.id},
                },
            };
        } catch (error) {
            if (error instanceof AgentNotSharableError) {
                return {
                    success: false,
                    actionError: {message: error.message, status: 400, cause: "not_sharable"},
                };
            }
            if (error instanceof AgentNotFoundError) {
                return {
                    success: false,
                    actionError: {
                        message: "Agent not found.",
                        status: 404,
                        cause: "not_found",
                    },
                };
            }

            console.error("Error updating agent organizations:", error);
            return {
                success: false,
                actionError: {
                    message: "Failed to update agent organizations.",
                    status: 500,
                    cause: "server_error",
                    messageParams: {message: "Error updating the agent organizations"},
                },
            };
        }
    });
