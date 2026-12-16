import {withApiKey} from "@/lib/api-v1/middleware";
import {ApiKeyContext} from "@/lib/api-v1/types";
import {NextResponse} from "next/server";
import {getAgent, getManagedOrganizationIds, resolveAgentAccess} from "@/lib/api-v1/services/agents";
import {canViewEdgeKey} from "@/features/agents/utils/edge-key-access";
import {logger} from "@/lib/logger";
import {generateEdgeKey} from "@/utils/edge_key";
import {getServerUrl} from "@/utils/get-server-url";

const log = logger.child({ module: "api/v1/agents/[id]/key" });

export const GET = withApiKey(
    async (_req: Request, ctx: ApiKeyContext, params?: Record<string, string>) => {
        try {
            const id = params?.id;
            if (!id) return NextResponse.json({ error: "Not found" }, { status: 404 });

            const access = await resolveAgentAccess(id, ctx.user);

            if (access === "forbidden") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            if (access === "not_found") return NextResponse.json({ error: "Not found" }, { status: 404 });

            const agent = await getAgent(id);

            if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });

            const managedOrganizationIds = agent.organizationId ? await getManagedOrganizationIds(ctx.user.id) : [];
            const managesOwningOrganization = !!agent.organizationId && managedOrganizationIds.includes(agent.organizationId);
            if (!canViewEdgeKey(ctx.user.permissions, agent, managesOwningOrganization)) {
                return NextResponse.json({ error: "Edge key not available: legacy shared key or shared system agent" }, { status: 403 });
            }

            const edgeKey = await generateEdgeKey(agent.overrideUrl ?? getServerUrl(), agent);

            return NextResponse.json({ data: edgeKey });
        } catch (error) {
            log.error({ error }, "Error in GET /api/v1/agents/[id]");
            return NextResponse.json({ error: "Internal server error" }, { status: 500 });
        }
    }, {code: 7006, target: {type: "agent"}}
);