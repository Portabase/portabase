import { NextResponse } from "next/server";
import { API_KEY_ERROR_CODES, defaultKeyHasher } from "@better-auth/api-key";
import { auth } from "@/lib/auth/auth";
import * as drizzleDb from "@/db";
import { eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import {computeOrganizationPermissions} from "@/lib/acl/organization-acl";
import {db} from "@/db";
import {computeSystemPermissions} from "@/lib/acl/system-acl";
import {ApiKeyContext} from "@/lib/api-v1/types";
import {auditAttempt} from "@/features/audit/attempt";
import {failureKeyOf, recordAudit, recordFailure} from "@/features/audit/record";
import {allowOncePer} from "@/features/audit/throttle";
import {type AuditActor, type AuditContext, type AuditTargetType, requestContext} from "@/features/audit/types";

const log = logger.child({ module: "api-v1/middleware" });

type ApiKeyHandler = (
  req: Request,
  ctx: ApiKeyContext,
  params?: Record<string, string>
) => Promise<Response>;

type ApiKeyQuota = Pick<
  typeof drizzleDb.schemas.apikey.$inferSelect,
  "remaining" | "refillAmount" | "refillInterval" | "lastRefillAt" | "createdAt"
>;

function rateLimitQuota(apiKey?: ApiKeyQuota) {
  if (!apiKey?.refillAmount || !apiKey.refillInterval) return null;
  const resetAt = new Date(apiKey.lastRefillAt ?? apiKey.createdAt).getTime() + apiKey.refillInterval;
  return {
    tryAgainIn: Math.max(0, resetAt - Date.now()),
    headers: {
      "X-RateLimit-Limit": String(apiKey.refillAmount),
      "X-RateLimit-Remaining": String(apiKey.remaining ?? 0),
      "X-RateLimit-Reset": String(Math.ceil(resetAt / 1000)),
    },
  };
}

export type ApiAudit = false | {
  code: number;
  target?: { type: AuditTargetType; param?: string; idFromBody?: (body: any) => unknown; idFromResponse?: (body: any) => string | undefined };
  input?: (body: any) => Record<string, unknown>;
};

async function recordRejectedKey(auditContext: AuditContext) {
  const throttle = allowOncePer("1070", 60_000);
  if (!throttle.allowed) return;
  await recordAudit({ code: 1070, outcome: "denied", actor: { type: "anonymous" }, context: auditContext, data: { count: throttle.skipped + 1 } });
}

async function jsonBody(response: Response): Promise<unknown> {
  try {
    return await response.clone().json();
  } catch {
    return null;
  }
}

async function requestBody(audit: Exclude<ApiAudit, false>, req: Request): Promise<unknown> {
  if (!audit.input && !audit.target?.idFromBody) return undefined;
  try {
    return await req.clone().json();
  } catch {
    return undefined;
  }
}

function fromBody<T>(pick: ((body: any) => T) | undefined, body: unknown): T | undefined {
  try {
    return pick && body !== undefined ? pick(body) : undefined;
  } catch {
    return undefined;
  }
}

async function runAuditedRoute(audit: ApiAudit, actor: AuditActor, auditContext: AuditContext, params: Record<string, string>, req: Request, run: () => Promise<Response>) {
  if (!audit) return run();
  const body = await requestBody(audit, req);
  const bodyId = fromBody(audit.target?.idFromBody, body);
  const paramId = !audit.target ? undefined : audit.target.idFromBody ? (typeof bodyId === "string" ? bodyId : undefined) : params[audit.target.param ?? "id"];
  return auditAttempt({
    inputData: fromBody(audit.input, body),
    code: audit.code,
    type: audit.target?.type,
    inputIds: paramId ? [paramId] : [],
    actor,
    context: auditContext,
    run,
    resultIds: async (response) => {
      if (!audit.target?.idFromResponse || !response.ok) return [];
      const id = audit.target.idFromResponse(await jsonBody(response));
      return id ? [id] : [];
    },
    outcome: (response) => {
      if (response.ok) return { outcome: "success" };
      return { outcome: response.status === 401 || response.status === 403 ? "denied" : "failure", error: `HTTP ${response.status}` };
    },
  });
}

export function withApiKey(handler: ApiKeyHandler, audit: ApiAudit) {
  return async (
    req: Request,
    context?: { params?: Promise<Record<string, string>> }
  ) => {
    const auditContext = requestContext(req.headers, req.headers.get("x-portabase-source") === "mcp" ? "mcp" : "api");
    try {
      const key = req.headers.get("x-api-key");
      if (!key) {
        await recordRejectedKey(auditContext);
        return NextResponse.json(
          { error: "Missing API key" },
          { status: 401 }
        );
      }

      // @ts-ignore - verifyApiKey is added by the @better-auth/api-key plugin
      const result = await auth.api.verifyApiKey({ body: { key, configId: "standard" } });

      if (!result?.valid || !result?.key) {

        if (result.error?.code === "USAGE_EXCEEDED") {
          const quota = rateLimitQuota(
            await db.query.apikey.findFirst({
              where: eq(drizzleDb.schemas.apikey.key, await defaultKeyHasher(key)),
            })
          );
          return NextResponse.json(
            { error: API_KEY_ERROR_CODES.RATE_LIMIT_EXCEEDED.message, details: { tryAgainIn: quota?.tryAgainIn ?? null } },
            {
              status: 429,
              headers: quota ? { ...quota.headers, "Retry-After": String(Math.ceil(quota.tryAgainIn / 1000)) } : undefined,
            }
          );
        }
        await recordRejectedKey(auditContext);
        return NextResponse.json(
          { error: "Invalid or expired API key" },
          { status: 401 }
        );
      }

      const userId = result.key.referenceId as string;

      if (!userId) {
        return NextResponse.json({ error: "Invalid or expired API key" }, { status: 401 });
      }

      const memberships = await drizzleDb.db.query.member.findMany({
        where: eq(drizzleDb.schemas.member.userId, userId),
        with: {
          user: true
        }
      });

      const organizations = await Promise.all(
          memberships.map(async (m) => {
            return {
              id: m.organizationId,
              permissions:  computeOrganizationPermissions(m),
            };
          })
      );

      const userFetched = await db.query.user.findFirst({
        where: eq(drizzleDb.schemas.user.id, userId),
      })


      if (!userFetched) {
        return NextResponse.json({ error: "Invalid or expired API key" }, { status: 401 });
      }

      const actor: AuditActor = {
        type: "api_key",
        id: userFetched.id,
        label: userFetched.email,
        snapshot: { id: userFetched.id, email: userFetched.email, name: userFetched.name, role: userFetched.role, apiKey: { id: result.key.id, name: result.key.name ?? null } },
      };

      if (userFetched.banned || userFetched.role === "pending") {
        await recordFailure(failureKeyOf(actor, auditContext, 1080), { code: 1080, outcome: "denied", actor, context: auditContext });
      }

      if (userFetched.banned) {
        return NextResponse.json({ error: "Account suspended" }, { status: 403 });
      }

      if (userFetched.role === "pending") {
        return NextResponse.json({ error: "Account pending approval" }, { status: 403 });
      }

      const userPermissions = computeSystemPermissions(userFetched)

      const user = {
        id: userFetched.id,
        permissions: userPermissions,
      }

      const resolvedParams = context?.params ? await context.params : {};

      const response = await runAuditedRoute(audit, actor, auditContext, resolvedParams, req, () => handler(req, { user, organizations }, resolvedParams));
      for (const [name, value] of Object.entries(rateLimitQuota(result.key)?.headers ?? {})) {
        response.headers.set(name, value);
      }
      return response;
    } catch (err) {
      log.error({ error: err }, "Error in withApiKey middleware");
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }
  };
}
