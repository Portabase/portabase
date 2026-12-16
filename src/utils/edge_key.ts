import "server-only";
import type {Agent} from "@/db/schema/08_agent";
import {getAgentKey} from "@/features/agents/utils/keys.server";

export async function generateEdgeKey(serverUrl: string, agent: Pick<Agent, "id" | "keyGeneration">): Promise<string> {
    const edgeKeyData = {
        serverUrl,
        agentId: agent.id,
        masterKeyB64: (await getAgentKey(agent)).toString("base64"),
    };
    return Buffer.from(JSON.stringify(edgeKeyData), "utf-8").toString("base64");
}
