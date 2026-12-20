import "server-only";
import {and, eq, isNull} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import type {Agent} from "@/db/schema/08_agent";
import {withUpdatedAt} from "@/db/utils";
import {detachAgentFromOrganizationsService} from "@/features/agents/actions/agent-organizations.action";

export type ChangeAgentOwnerInput = {
    agentId: string;
    ownerOrganizationId: string | null;
    keepPreviousOwnerLinked: boolean;
};

export class AgentOwnerChangeError extends Error {
    constructor(readonly reason: "agent_not_found" | "organization_not_found" | "same_owner" | "other_organizations_linked") {
        super(`Agent owner not changed: ${reason}`);
        this.name = "AgentOwnerChangeError";
    }
}

export async function changeAgentOwnerService({agentId, ownerOrganizationId, keepPreviousOwnerLinked}: ChangeAgentOwnerInput): Promise<Agent> {
    const {agent, organization, organizationAgent} = drizzleDb.schemas;

    return db.transaction(async (tx) => {
        const [currentAgent] = await tx
            .select({organizationId: agent.organizationId})
            .from(agent)
            .where(and(eq(agent.id, agentId), eq(agent.isArchived, false), isNull(agent.deletedAt)))
            .for("update");
        if (!currentAgent) throw new AgentOwnerChangeError("agent_not_found");

        const previousOwnerId = currentAgent.organizationId;
        if (previousOwnerId === ownerOrganizationId) throw new AgentOwnerChangeError("same_owner");

        if (ownerOrganizationId !== null) {
            const [targetOrganization] = await tx
                .select({id: organization.id})
                .from(organization)
                .where(and(eq(organization.id, ownerOrganizationId), isNull(organization.deletedAt)));
            if (!targetOrganization) throw new AgentOwnerChangeError("organization_not_found");

            const links = await tx
                .select({organizationId: organizationAgent.organizationId})
                .from(organizationAgent)
                .where(eq(organizationAgent.agentId, agentId));
            const otherOrganizationLinked = links.some(
                (link) => link.organizationId !== ownerOrganizationId && link.organizationId !== previousOwnerId,
            );
            if (otherOrganizationLinked) throw new AgentOwnerChangeError("other_organizations_linked");

            await tx
                .insert(organizationAgent)
                .values({organizationId: ownerOrganizationId, agentId})
                .onConflictDoNothing();
        }

        const [updatedAgent] = await tx
            .update(agent)
            .set(withUpdatedAt({organizationId: ownerOrganizationId}))
            .where(eq(agent.id, agentId))
            .returning();

        const previousOwnerLeaves = previousOwnerId !== null && (ownerOrganizationId !== null || !keepPreviousOwnerLinked);
        if (previousOwnerLeaves) {
            await detachAgentFromOrganizationsService(agentId, [previousOwnerId], tx);
        }

        return updatedAgent;
    });
}
