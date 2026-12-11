import { OpenAPIRegistry, OpenApiGeneratorV3 } from "@asteasolutions/zod-to-openapi";
import "@/lib/api-v1/openapi/registry";
import { registerAgentRoutes } from "@/lib/api-v1/openapi/routes/agents";
import { registerAuditRoutes } from "@/lib/api-v1/openapi/routes/audit";
import { registerChannelRoutes } from "@/lib/api-v1/openapi/routes/channels";
import { registerDatabaseRoutes } from "@/lib/api-v1/openapi/routes/databases";
import { registerOrganizationRoutes } from "@/lib/api-v1/openapi/routes/organizations";
import { registerPolicyRoutes } from "@/lib/api-v1/openapi/routes/policies";
import { registerProjectRoutes } from "@/lib/api-v1/openapi/routes/projects";
import { registerSecuritySchemes } from "@/lib/api-v1/openapi/security";
import { env } from "@/env.mjs";

const RATE_LIMITED = {
  description: `Rate limit reached for this API key (${env.API_RATE_LIMIT} requests per hour); details.tryAgainIn is the wait in milliseconds`,
  headers: {
    "Retry-After": { description: "Seconds until the hourly quota resets", schema: { type: "integer" as const } },
    "X-RateLimit-Limit": { description: "Requests allowed per hour for this API key", schema: { type: "integer" as const } },
    "X-RateLimit-Remaining": { description: "Requests left in the current window", schema: { type: "integer" as const } },
    "X-RateLimit-Reset": { description: "Unix time, in seconds, when the window resets", schema: { type: "integer" as const } },
  },
  content: {
    "application/json": {
      schema: {
        type: "object" as const,
        properties: {
          error: { type: "string" as const },
          details: { type: "object" as const, properties: { tryAgainIn: { type: "number" as const } } },
        },
      },
    },
  },
};

export function buildSpec() {
  const registry = new OpenAPIRegistry();

  registerSecuritySchemes(registry);
  registerAgentRoutes(registry);
  registerDatabaseRoutes(registry);
  registerOrganizationRoutes(registry);
  registerProjectRoutes(registry);
  registerPolicyRoutes(registry);
  registerChannelRoutes(registry);
  registerAuditRoutes(registry);

  const document = new OpenApiGeneratorV3(registry.definitions).generateDocument({
    openapi: "3.0.0",
    info: {
      title: "Portabase API",
      version: "1.0.0",
      description:
        "Authenticate all requests using the x-api-key header with an API key generated from the Portabase dashboard.",
    },
    servers: [{ url: "/api/v1" }],
    security: [{ apiKeyAuth: [] }],
    tags: [
      { name: "Agents", description: "Agent management" },
      { name: "Databases", description: "Database management and backup operations" },
      { name: "Organizations", description: "Organization management" },
      { name: "Projects", description: "Project management" },
      { name: "Policies", description: "Backup schedule, retention, storage and alert policies" },
      { name: "Channels", description: "Storage and notification channels; credentials are write-only" },
      { name: "Audit", description: "Read the audit journal (instance admins, or organization owners and admins for their organization)" },
    ],
  });

  for (const pathItem of Object.values(document.paths)) {
    for (const method of ["get", "post", "put", "patch", "delete"] as const) {
      const operation = pathItem[method];
      if (operation) operation.responses["429"] = RATE_LIMITED;
    }
  }

  return document;
}
