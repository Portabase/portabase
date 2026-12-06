"use server";
import {action, ActionError, userAction} from "@/lib/safe-actions/actions";
import {AgentSchema} from "@/features/agents/schemas/agents.schema";
import {z} from "zod";
import {eq, and, ne, count, desc, isNull} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {slugify} from "@/utils/slugify";
import {getHealthLast12hLogs} from "@/db/services/healthcheck";
import {maskDatabasesSecretsForClient} from "@/features/database/utils/credential-fields";
import {generateEdgeKey} from "@/utils/edge_key";
import {getServerUrl} from "@/utils/get-server-url";
import {assertCanManageOrganization} from "@/lib/acl/organization-guard";
import {getOrganization} from "@/lib/auth/auth";

const verifySlugUniqueness = async (slug: string, agentId?: string) => {
    const conditions = agentId ? and(eq(drizzleDb.schemas.agent.slug, slug), ne(drizzleDb.schemas.agent.id, agentId)) : eq(drizzleDb.schemas.agent.slug, slug);
    const [countResult] = await db.select({count: count()}).from(drizzleDb.schemas.agent).where(conditions);
    if (countResult.count > 0) {
        throw new ActionError("Slug already exists");
    }
};

type CreateAgentInput = {
    organizationId?: string;
    data: z.infer<typeof AgentSchema>;
};

export async function createAgentService(input: CreateAgentInput) {
    const slug = slugify(input.data.name);

    await verifySlugUniqueness(slug);

    const [createdAgent] = await db
        .insert(drizzleDb.schemas.agent)
        .values({
            ...input.data,
            slug,
            organizationId: input.organizationId,
        })
        .returning();

    if (createdAgent && input.organizationId) {
        await db.insert(drizzleDb.schemas.organizationAgent).values({
            organizationId: input.organizationId,
            agentId: createdAgent.id,
        });
    }

    return createdAgent;
}




export const createAgentAction = userAction.inputSchema(
    z.object({
        organizationId: z.string().optional(),
        data: AgentSchema,
    })
).action(async ({parsedInput, ctx}) => {
    // The edge key returned below embeds the master key.
    await assertCanManageOrganization(ctx.user, parsedInput.organizationId);
    const createdAgent = await createAgentService(parsedInput);
    return {
        data: createdAgent,
        edgeKey: await generateEdgeKey(getServerUrl(), createdAgent.id),
    };
});

export const updateAgentAction = userAction
    .inputSchema(
        z.object({
            id: z.string(),
            data: AgentSchema,
        })
    )
    .action(async ({parsedInput, ctx}) => {
        const agent = await db.query.agent.findFirst({
            where: eq(drizzleDb.schemas.agent.id, parsedInput.id),
            columns: {organizationId: true},
        });
        if (!agent) throw new ActionError("Agent not found");
        await assertCanManageOrganization(ctx.user, agent.organizationId);
        const slug = slugify(parsedInput.data.name);
        await verifySlugUniqueness(slug, parsedInput.id);

        const [updatedAgent] = await db.update(drizzleDb.schemas.agent).set({
            ...parsedInput.data,
            slug: slug
        }).where(eq(drizzleDb.schemas.agent.id, parsedInput.id)).returning();

        return {
            data: updatedAgent,
        };
    });

export const getAgentAction = userAction.inputSchema(z.string()).action(async ({parsedInput, ctx}) => {
    const agent = await db.query.agent.findFirst({
        where: eq(drizzleDb.schemas.agent.id, parsedInput),
        with: {
            databases: {
                where: isNull(drizzleDb.schemas.database.deletedAt),
            },
        }
    });

    if (agent) {
        const organization = await getOrganization({});
        const linked = !!organization && (
            agent.organizationId === organization.id ||
            !!await db.query.organizationAgent.findFirst({
                where: and(
                    eq(drizzleDb.schemas.organizationAgent.agentId, agent.id),
                    eq(drizzleDb.schemas.organizationAgent.organizationId, organization.id),
                ),
                columns: {agentId: true},
            })
        );
        await assertCanManageOrganization(ctx.user, linked ? organization?.id : null, "canManageAgents");
        agent.databases = maskDatabasesSecretsForClient(agent.databases);
    }

    return {
        data: agent,
        health: agent ? await getHealthLast12hLogs({ id: agent.id }) : []
    };
});

