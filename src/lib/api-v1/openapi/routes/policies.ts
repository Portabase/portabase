import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import "@/lib/api-v1/openapi/registry";
import { RetentionSettingsSchema } from "@/features/database/schemas/retention-policy.schema";
import {
  AlertPolicyItemSchema,
  dataResponse,
  errorResponses,
  RetentionPolicySchema,
  StoragePolicyItemSchema,
} from "@/lib/api-v1/openapi/responses";
import { AlertPoliciesBodySchema, StoragePoliciesBodySchema } from "@/lib/api-v1/validation/channel-policy";

const UuidParam = z
  .uuid()
  .openapi({ example: "123e4567-e89b-12d3-a456-426614174000" });

const security = [{ apiKeyAuth: [] }];
const tags = ["Policies"];

const ErrorSchema = z.object({ error: z.string() });

export function registerPolicyRoutes(registry: OpenAPIRegistry) {
  registry.registerPath({
    method: "patch",
    path: "/databases/{id}",
    tags,
    summary: "Attach the database to a project, or detach it (projectId: null)",
    security,
    request: {
      params: z.object({ id: UuidParam }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              projectId: z
                .uuid()
                .nullable()
                .describe("Target project id to attach to, or null to detach"),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Updated database",
        content: {
          "application/json": { schema: z.object({ data: z.any() }) },
        },
      },
      401: {
        description: "Missing or invalid API key",
        content: { "application/json": { schema: ErrorSchema } },
      },
      403: {
        description: "Forbidden",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Database or project not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
      422: {
        description: "Invalid request body, or agent is not attached to the project's organization",
        content: { "application/json": { schema: ErrorSchema } },
      },
      500: {
        description: "Internal server error",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  registry.registerPath({
    method: "put",
    path: "/databases/{id}/backup-policy",
    tags,
    summary: "Set or clear the backup schedule for a database",
    security,
    request: {
      params: z.object({ id: UuidParam }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              backupPolicy: z
                .string()
                .describe("A valid cron expression, or \"\" to clear the schedule"),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Updated database record",
        content: {
          "application/json": { schema: z.object({ data: z.any() }) },
        },
      },
      401: {
        description: "Missing or invalid API key",
        content: { "application/json": { schema: ErrorSchema } },
      },
      403: {
        description: "Forbidden",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Database not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
      422: {
        description: "Invalid request body",
        content: { "application/json": { schema: ErrorSchema } },
      },
      500: {
        description: "Internal server error",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  registry.registerPath({
    method: "put",
    path: "/databases/{id}/backup-pause",
    tags,
    summary: "Pause or resume the backup schedule of a database",
    description: "While paused the agent stops scheduled backups. The schedule and the retention policy are kept, retention keeps running, and point-in-time recovery log shipping is not affected.",
    security,
    request: {
      params: z.object({ id: UuidParam }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              paused: z.boolean().describe("true to pause, false to resume"),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Updated database record",
        content: {
          "application/json": { schema: z.object({ data: z.any() }) },
        },
      },
      401: {
        description: "Missing or invalid API key",
        content: { "application/json": { schema: ErrorSchema } },
      },
      403: {
        description: "Forbidden",
        content: { "application/json": { schema: ErrorSchema } },
      },
      404: {
        description: "Database not found",
        content: { "application/json": { schema: ErrorSchema } },
      },
      422: {
        description: "Invalid request body",
        content: { "application/json": { schema: ErrorSchema } },
      },
      500: {
        description: "Internal server error",
        content: { "application/json": { schema: ErrorSchema } },
      },
    },
  });

  registry.registerPath({
    method: "put",
    path: "/databases/{id}/full-backup-policy",
    tags,
    summary: "Set or clear the full backup schedule of a physical source",
    description:
      "The first backup at or after each occurrence is a full one and starts a new chain; the schedule never starts a backup by itself. " +
      "While it is set, the agent's full_every_days is not applied.",
    security,
    request: {
      params: z.object({ id: UuidParam }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              fullBackupPolicy: z
                .string()
                .describe("A 5-field cron expression (minute hour day-of-month month day-of-week), or \"\" to clear the schedule"),
            }),
          },
        },
      },
    },
    responses: {
      200: dataResponse("Updated database record", z.any()),
      ...errorResponses({
        403: "Forbidden",
        404: "Database not found",
        422: "Invalid cron expression, or the source does not use the physical method",
      }),
    },
  });

  registry.registerPath({
    method: "put",
    path: "/projects/{id}/backup-policy",
    tags,
    summary: "Set or clear the default backup schedule of a project",
    security,
    request: {
      params: z.object({ id: UuidParam }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              backupPolicy: z
                .string()
                .describe("A valid cron expression, or \"\" to clear the schedule"),
            }),
          },
        },
      },
    },
    responses: {
      200: dataResponse("Updated project record", z.any()),
      ...errorResponses({
        403: "Forbidden",
        404: "Project not found",
        422: "Invalid request body",
      }),
    },
  });

  for (const scope of ["databases", "projects"] as const) {
    const label = scope === "databases" ? "database" : "project";
    registry.registerPath({
      method: "put",
      path: `/${scope}/{id}/retention-policy`,
      tags,
      summary: `Create or update the retention policy of a ${label}`,
      description: `The ${label} must have its own backup schedule.`,
      security,
      request: {
        params: z.object({ id: UuidParam }),
        body: { required: true, content: { "application/json": { schema: RetentionSettingsSchema } } },
      },
      responses: {
        200: dataResponse("Retention policy", RetentionPolicySchema),
        ...errorResponses({
          403: "Forbidden",
          404: `${label[0].toUpperCase()}${label.slice(1)} not found`,
          409: `The ${label} has no backup schedule of its own`,
          422: "Invalid request body",
        }),
      },
    });
  }

  registry.register("StoragePolicyItem", StoragePolicyItemSchema);
  registry.register("AlertPolicyItem", AlertPolicyItemSchema);

  for (const scope of ["databases", "projects"] as const) {
    const label = scope === "databases" ? "database" : "project";
    const guardErrors = {
      403: scope === "databases" ? "Forbidden, or the database is not linked to a project" : "Missing owner/admin rights in the project's organization",
      404: `${label[0].toUpperCase()}${label.slice(1)} not found`,
    };
    const inherit = scope === "databases"
      ? " An empty list makes the database use its project's policies."
      : "";

    for (const kind of ["storage", "alert"] as const) {
      const itemSchema = kind === "storage" ? StoragePolicyItemSchema : AlertPolicyItemSchema;
      const bodySchema = kind === "storage" ? StoragePoliciesBodySchema : AlertPoliciesBodySchema;
      const channelLabel = kind === "storage" ? "storage" : "notification";
      const fallback = kind === "storage"
        ? " With no enabled storage policy left, backups go to the instance's default storage."
        : "";

      registry.registerPath({
        method: "get",
        path: `/${scope}/{id}/${kind}-policy`,
        tags,
        summary: `List the ${kind} policies of a ${label}`,
        description: `The ${label}'s own policies only.${inherit}`,
        security,
        request: { params: z.object({ id: UuidParam }) },
        responses: {
          200: dataResponse(`${kind[0].toUpperCase()}${kind.slice(1)} policies`, z.array(itemSchema)),
          ...errorResponses(guardErrors),
        },
      });

      registry.registerPath({
        method: "put",
        path: `/${scope}/{id}/${kind}-policy`,
        tags,
        summary: `Replace the ${kind} policies of a ${label}`,
        description: `The list replaces all of the ${label}'s ${kind} policies in one step. Every channel must be one the organization can use (its own or an assigned global ${channelLabel} channel).${inherit}${fallback}`,
        security,
        request: {
          params: z.object({ id: UuidParam }),
          body: { required: true, content: { "application/json": { schema: bodySchema } } },
        },
        responses: {
          200: dataResponse(`${kind[0].toUpperCase()}${kind.slice(1)} policies`, z.array(itemSchema)),
          ...errorResponses({ ...guardErrors, 422: "Invalid body, duplicate channel, or channel not available to the organization" }),
        },
      });
    }
  }
}
