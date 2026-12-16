import "server-only";
import type {BetterAuthPlugin} from "better-auth";
import {createAuthMiddleware, getOAuthState, getSessionFromCtx, isAPIError} from "better-auth/api";
import {type AttemptHandle, type BeginOptions, beginAttempt, endAttempt} from "@/features/audit/attempt";
import {AUTH_AUDIT_PATHS, type AuthAuditPath} from "@/features/audit/auth-paths";
import {userActor} from "@/features/audit/action-audit";
import {classifyAuthResult} from "@/features/audit/outcome";
import {recordAudit} from "@/features/audit/record";
import {type AuditActor, readSafely, requestContext} from "@/features/audit/types";
import {logger} from "@/lib/logger";

const log = logger.child({module: "audit/auth"});

type AuthUser = {id: string; email: string; name: string; role?: string | null; twoFactorEnabled?: boolean | null};

type HookContext = {
    path: string;
    getSignedCookie?: (name: string, secret: string) => Promise<string | null | false>;
    request?: Request;
    body?: any;
    params?: Record<string, string | undefined>;
    context: {
        returned?: unknown;
        newSession?: {user?: AuthUser} | null;
        secret?: string;
        createAuthCookie?: (name: string) => {name: string};
        internalAdapter?: {
            findVerificationValue: (identifier: string) => Promise<{value: string} | null>;
            findUserById?: (id: string) => Promise<AuthUser | null>;
        };
    };
};

const pending = new WeakMap<Request, {entry: AuthAuditPath; options: BeginOptions; handle: AttemptHandle | null}>();

async function secondFactorUser(ctx: HookContext): Promise<AuthUser | null> {
    const {secret, createAuthCookie, internalAdapter} = ctx.context;
    if (!secret || !createAuthCookie || !internalAdapter?.findUserById || !ctx.getSignedCookie) return null;
    const identifier = await ctx.getSignedCookie(createAuthCookie("two_factor").name, secret);
    if (!identifier) return null;
    const userId = (await internalAdapter.findVerificationValue(identifier))?.value;
    return userId ? internalAdapter.findUserById(userId) : null;
}

export async function auditAuthBefore(ctx: HookContext): Promise<void> {
    const pathEntry = AUTH_AUDIT_PATHS[ctx.path];
    if (!pathEntry || !ctx.request || pathEntry.when?.(ctx.body) === false) return;
    try {
        const session = await getSessionFromCtx(ctx as never).catch(() => null);
        const signedInUser = session?.user as AuthUser | undefined;
        const entry = signedInUser && pathEntry.withSession ? pathEntry.withSession(signedInUser) : pathEntry;
        if (!entry) return;
        const sessionUser = signedInUser ?? (entry.secondFactor ? await secondFactorUser(ctx).catch(() => null) : null) ?? undefined;
        const inputData = readSafely(() => entry.input?.(ctx.body, ctx.params ?? {}));
        const email = typeof inputData?.email === "string" ? inputData.email : null;
        const actor: AuditActor = sessionUser ? userActor(sessionUser) : {type: "anonymous", label: email};
        const verificationId = readSafely(() => entry.targetFromVerification?.(ctx.body));
        const verifiedUserId = verificationId ? (await ctx.context.internalAdapter?.findVerificationValue(verificationId).catch(() => null))?.value : undefined;
        const targetId = verifiedUserId ?? (entry.targetId === "self" ? sessionUser?.id : readSafely(() => (entry.targetId as Exclude<typeof entry.targetId, "self">)?.(ctx.body, ctx.params ?? {})));
        const organizationId = readSafely(() => entry.organizationId?.(ctx.body, ctx.params ?? {}));
        const options: BeginOptions = {
            code: entry.code,
            type: entry.target,
            inputIds: typeof targetId === "string" && targetId ? [targetId] : [],
            organizationId: typeof organizationId === "string" ? organizationId : null,
            inputData,
            actor,
            context: requestContext(ctx.request.headers, "ui"),
        };
        pending.set(ctx.request, {entry, options, handle: entry.onlyFailures ? null : await beginAttempt(options)});
    } catch (error) {
        log.error({error, path: ctx.path}, "Audit before hook failed");
    }
}

const SELF_REGISTRATION_WINDOW_MS = 10_000;

export async function auditAuthAfter(ctx: HookContext): Promise<void> {
    const audit = ctx.request ? pending.get(ctx.request) : undefined;
    if (!audit || !ctx.request) return;
    pending.delete(ctx.request);
    const {entry} = audit;
    try {
        const returned = ctx.context.returned;
        const signedIn = ctx.context.newSession?.user;
        const error = isAPIError(returned) ? {status: returned.statusCode, message: returned.message || String(returned.status)} : null;
        const viaCallback = ctx.path.startsWith("/callback/") || ctx.path.startsWith("/sso/callback");
        const oauthState = viaCallback ? await getOAuthState() : null;
        const location = isAPIError(returned) ? new Headers(returned.headers).get("location") : null;
        const result = classifyAuthResult(entry, {
            error,
            body: error ? null : returned,
            signedIn: Boolean(signedIn),
            redirectError: new URLSearchParams(location?.split("?")[1]).get("error"),
            link: oauthState?.link ? {completed: location === oauthState.callbackURL} : undefined,
        });
        if (entry.onlyFailures && result.outcome === "success") return;
        const handle = audit.handle ?? await beginAttempt(audit.options);
        const resultId = result.outcome === "success" ? readSafely(() => entry.targetFromResult?.(returned)) : undefined;
        await endAttempt(handle, {
            outcome: result.outcome,
            code: result.code,
            error: result.error,
            resultIds: resultId ? [resultId] : [],
            actor: result.attributeToSession && signedIn && handle.actor.type === "anonymous" ? userActor(signedIn) : undefined,
        });
        const createdAt = (signedIn as {createdAt?: Date | string} | undefined)?.createdAt;
        if (viaCallback && result.code === 1001 && signedIn && createdAt && Date.now() - new Date(createdAt).getTime() < SELF_REGISTRATION_WINDOW_MS) {
            await recordAudit({code: 2001, outcome: "success", actor: userActor(signedIn), context: handle.context, target: {type: "user", id: signedIn.id, label: signedIn.email}, data: {input: handle.inputData ?? {}}});
        }
    } catch (error) {
        log.error({error, path: ctx.path}, "Audit after hook failed");
    }
}

const isAudited = (context: {path?: string}) => Boolean(context.path && AUTH_AUDIT_PATHS[context.path]);

export const auditPlugin = () => ({
    id: "portabase-audit",
    hooks: {
        before: [{matcher: isAudited, handler: createAuthMiddleware(async (ctx) => {
            await auditAuthBefore(ctx);
        })}],
        after: [{matcher: isAudited, handler: createAuthMiddleware(async (ctx) => {
            await auditAuthAfter(ctx);
        })}],
    },
}) satisfies BetterAuthPlugin;
