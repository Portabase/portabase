"use server";

import {z} from "zod";
import type {Agent} from "@/db/schema/08_agent";
import {systemAdminAction} from "@/lib/safe-actions/actions";
import {ServerActionResult} from "@/types/action-type";
import {AgentOwnerChangeError, changeAgentOwnerService} from "@/features/agents/services/agent-owner.service";

const REFUSAL_MESSAGES: Record<AgentOwnerChangeError["reason"], {message: string; status: number}> = {
    agent_not_found: {message: "Agent not found.", status: 404},
    organization_not_found: {message: "Organization not found.", status: 404},
    same_owner: {message: "The agent already has this owner.", status: 400},
    other_organizations_linked: {message: "This agent is still linked to other organizations. Remove them from the agent first.", status: 409},
};

export const changeAgentOwnerAction = systemAdminAction
    .metadata({
        audit: {
            code: 7007,
            input: (input) => ({
                ownerOrganizationId: input?.ownerOrganizationId ?? null,
                keepPreviousOwnerLinked: input?.keepPreviousOwnerLinked,
            }),
            target: {type: "agent", id: (input) => input?.agentId},
        },
    })
    .inputSchema(
        z.object({
            agentId: z.uuid(),
            ownerOrganizationId: z.uuid().nullable(),
            keepPreviousOwnerLinked: z.boolean(),
        })
    )
    .action(async ({parsedInput}): Promise<ServerActionResult<Agent>> => {
        try {
            const agent = await changeAgentOwnerService(parsedInput);
            return {
                success: true,
                value: agent,
                actionSuccess: {message: "Agent owner has been changed."},
            };
        } catch (error) {
            if (error instanceof AgentOwnerChangeError) {
                return {success: false, actionError: {...REFUSAL_MESSAGES[error.reason], cause: error.reason}};
            }
            return {
                success: false,
                actionError: {
                    message: "Failed to change the agent owner.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                },
            };
        }
    });
