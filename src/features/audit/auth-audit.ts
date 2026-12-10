import "server-only";
import {getSessionFromCtx, isAPIError} from "better-auth/api";
import {type AttemptHandle, beginAttempt, endAttempt} from "@/features/audit/attempt";
import {AUTH_AUDIT_PATHS} from "@/features/audit/auth-paths";
import {userActor} from "@/features/audit/action-audit";
import {type AuditActor, requestContext} from "@/features/audit/types";
import {logger} from "@/lib/logger";

const log = logger.child({module: "audit/auth"});

type HookContext = {
    path: string;
    request?: Request;
    body?: any;
    params?: Record<string, string | undefined>;
    context: {returned?: unknown; newSession?: {user?: {id: string; email: string; name: string; role?: string | null}} | null};
};

const pending = new WeakMap<Request, AttemptHandle>();

function read<T>(fn: () => T): T | undefined {
    try {
        return fn();
    } catch {
        return undefined;
    }
}

export async function auditAuthBefore(ctx: HookContext): Promise<void> {
    const entry = AUTH_AUDIT_PATHS[ctx.path];
    if (!entry || !ctx.request) return;
    try {
        const session = await getSessionFromCtx(ctx as never).catch(() => null);
        const sessionUser = session?.user as {id: string; email: string; name: string; role?: string | null} | undefined;
        const inputData = read(() => entry.input?.(ctx.body, ctx.params ?? {}));
        const email = typeof inputData?.email === "string" ? inputData.email : null;
        const actor: AuditActor = sessionUser ? userActor(sessionUser) : {type: "anonymous", label: email};
        const targetId = entry.targetId === "self" ? sessionUser?.id : read(() => (entry.targetId as Exclude<typeof entry.targetId, "self">)?.(ctx.body, ctx.params ?? {}));
        const organizationId = read(() => entry.organizationId?.(ctx.body, ctx.params ?? {}));
        const handle = await beginAttempt({
            code: entry.code,
            type: entry.target,
            inputIds: typeof targetId === "string" && targetId ? [targetId] : [],
            organizationId: typeof organizationId === "string" ? organizationId : null,
            inputData,
            actor,
            context: requestContext(ctx.request.headers, "ui"),
        });
        pending.set(ctx.request, handle);
    } catch (error) {
        log.error({error, path: ctx.path}, "Audit before hook failed");
    }
}

export async function auditAuthAfter(ctx: HookContext): Promise<void> {
    const entry = AUTH_AUDIT_PATHS[ctx.path];
    const handle = ctx.request ? pending.get(ctx.request) : undefined;
    if (!entry || !handle || !ctx.request) return;
    pending.delete(ctx.request);
    try {
        const returned = ctx.context.returned;
        if (isAPIError(returned)) {
            const status = returned.statusCode;
            await endAttempt(handle, {
                outcome: entry.failureCode ? "failure" : status === 401 || status === 403 ? "denied" : "failure",
                code: entry.failureCode,
                error: returned.message || String(returned.status),
            });
            return;
        }
        const signedIn = ctx.context.newSession?.user;
        const resultId = read(() => entry.targetFromResult?.(returned));
        await endAttempt(handle, {
            outcome: "success",
            resultIds: resultId ? [resultId] : [],
            actor: signedIn && handle.actor.type === "anonymous" ? userActor(signedIn) : undefined,
        });
    } catch (error) {
        log.error({error, path: ctx.path}, "Audit after hook failed");
    }
}
