"use server";
import {action, ActionError, userAction} from "@/lib/safe-actions/actions";
import {AgentSchema} from "@/features/agents/schemas/agents.schema";
import {z} from "zod";
import {eq, and, ne, count, desc, isNull, sql} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {slugify} from "@/utils/slugify";
import {getHealthLast12hLogs} from "@/db/services/healthcheck";
import {maskDatabasesSecretsForClient} from "@/features/database/utils/credential-fields";
import {generateEdgeKey} from "@/utils/edge_key";
import {getServerUrl} from "@/utils/get-server-url";
import {assertCanManageOrganization} from "@/lib/acl/organization-guard";
import {computeSystemPermissions} from "@/lib/acl/system-acl";
import {sourcesOfOrganization} from "@/features/agents/utils/organization-sources";
import {withUpdatedAt} from "@/db/utils";
import {logger} from "@/lib/logger";
import {clearLocalStorageAuth} from "@/lib/local-storage/agent-auth";
import {getOrganization} from "@/lib/auth/auth";

const log = logger.child({module: "agents/actions"});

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
            keyGeneration: 1,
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




export const createAgentAction = userAction
    .metadata({audit: {code: 7001, target: {type: "agent", idFromResult: (data) => data?.data?.id, organizationId: (input) => input?.organizationId}}}).inputSchema(
    z.object({
        organizationId: z.string().optional(),
        data: AgentSchema,
    })
).action(async ({parsedInput, ctx}) => {
    await assertCanManageOrganization(ctx.user, parsedInput.organizationId);
    const createdAgent = await createAgentService(parsedInput);
    return {
        data: createdAgent,
        edgeKey: await generateEdgeKey(getServerUrl(), createdAgent),
    };
});

export const updateAgentAction = userAction
    .metadata({audit: {code: 7002, target: {type: "agent", id: (input) => input?.id}}})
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

export const getAgentAction = userAction
    .metadata({audit: false}).inputSchema(z.string()).action(async ({parsedInput, ctx}) => {
    const agent = await db.query.agent.findFirst({
        where: eq(drizzleDb.schemas.agent.id, parsedInput),
        with: {
            databases: {
                where: isNull(drizzleDb.schemas.database.deletedAt),
                with: {project: {columns: {organizationId: true}}},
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
        const {isSuperAdmin, isAdmin} = computeSystemPermissions(ctx.user);
        const organizationSources = organization ? sourcesOfOrganization(agent, organization.id) : [];
        const sources = isSuperAdmin || isAdmin ? agent.databases : organizationSources;
        return {
            data: {...agent, databases: maskDatabasesSecretsForClient(sources)},
            health: await getHealthLast12hLogs({ id: agent.id }),
        };
    }

    return {data: agent, health: []};
});


export const regenerateAgentKeyAction = userAction
    .metadata({audit: {code: 7004, target: {type: "agent", id: (input) => input?.agentId}}})
    .inputSchema(z.object({agentId: z.string().uuid()}))
    .action(async ({parsedInput, ctx}) => {
        const agent = await db.query.agent.findFirst({
            where: eq(drizzleDb.schemas.agent.id, parsedInput.agentId),
            columns: {organizationId: true},
        });
        if (!agent) throw new ActionError("Agent not found");
        await assertCanManageOrganization(ctx.user, agent.organizationId, "canManageAgents");

        const [updated] = await db
            .update(drizzleDb.schemas.agent)
            .set(withUpdatedAt({keyGeneration: sql`${drizzleDb.schemas.agent.keyGeneration} + 1`}))
            .where(eq(drizzleDb.schemas.agent.id, parsedInput.agentId))
            .returning();

        clearLocalStorageAuth(updated.id);
        log.warn({agentId: updated.id, keyGeneration: updated.keyGeneration, userId: ctx.user.id}, "Agent key regenerated");

        return {
            data: {
                edgeKey: await generateEdgeKey(updated.overrideUrl ?? getServerUrl(), updated),
                keyGeneration: updated.keyGeneration,
            },
        };
    });
