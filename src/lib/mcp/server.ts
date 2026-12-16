import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import type {ApiKeyContext} from "@/lib/api-v1/types";
import {registerAgentTools} from "./tools/agents";
import {registerAuditTools} from "./tools/audit";
import {registerBackupTools} from "./tools/backups";
import {registerChannelTools} from "./tools/channels";
import {registerDatabaseTools} from "./tools/databases";
import {registerOrganizationTools} from "./tools/organizations";
import {registerProjectTools} from "./tools/projects";

export function createPortabaseMcpServer(
    _ctx: ApiKeyContext,
    apiKey: string,
): McpServer {
    const server = new McpServer({
        name: "portabase",
        version: process.env.npm_package_version ?? "1.0.0",
    });

    registerOrganizationTools(server, apiKey);
    registerProjectTools(server, apiKey);
    registerAgentTools(server, apiKey);
    registerDatabaseTools(server, apiKey);
    registerBackupTools(server, apiKey);
    registerChannelTools(server, apiKey);
    registerAuditTools(server, apiKey);

    return server;
}
