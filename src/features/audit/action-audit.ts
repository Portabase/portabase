import "server-only";
import {AsyncLocalStorage} from "node:async_hooks";
import {headers} from "next/headers";
import {z} from "zod";
import {auditAttempt, toIds} from "@/features/audit/attempt";
import {recordAudit} from "@/features/audit/record";
import {type AuditActor, type AuditContext, type AuditOutcome, type AuditTargetType, requestContext} from "@/features/audit/types";

type IdSource = (value: any) => string | string[] | null | undefined;

export type AuditSpec = {
    code: number;
    input?: (input: any) => Record<string, unknown>;
    target?: {
        type: AuditTargetType | ((input: any) => AuditTargetType | undefined);
        id?: IdSource;
        idFromResult?: IdSource;
        organizationId?: (input: any) => string | null | undefined;
    };
};

export type AuditMetadata = {audit?: false | AuditSpec};

export const auditMetadataSchema = z.object({
    audit: z.union([
        z.literal(false),
        z.custom<AuditSpec>((value) => typeof value === "object" && value !== null && typeof (value as AuditSpec).code === "number"),
    ]).optional(),
});

export const deniedStore = new AsyncLocalStorage<{denied: boolean}>();

type ActionResult = {
    success: boolean;
    data?: any;
    serverError?: unknown;
    validationErrors?: unknown;
};

type AuditUser = {id: string; email: string; name: string; role?: string | null};

export function userActor(user: AuditUser | null): AuditActor {
    if (!user) return {type: "anonymous"};
    return {type: "user", id: user.id, label: user.email, snapshot: {id: user.id, email: user.email, name: user.name, role: user.role ?? null}};
}

async function actionContext(): Promise<AuditContext> {
    try {
        return requestContext(await headers(), "ui");
    } catch {
        return {source: "ui"};
    }
}

function attempt<T>(read: () => T): T | undefined {
    try {
        return read();
    } catch {
        return undefined;
    }
}

function outcomeOf(result: ActionResult, denied: boolean): {outcome: AuditOutcome; error?: string} {
    if (denied) return {outcome: "denied", error: typeof result.serverError === "string" ? result.serverError : undefined};
    if (result.success && result.data?.success !== false) return {outcome: "success"};
    const error = result.data?.actionError?.message
        ?? (typeof result.data?.message === "string" ? result.data.message : undefined)
        ?? (typeof result.serverError === "string" ? result.serverError : undefined)
        ?? (result.validationErrors ? "Invalid input" : undefined);
    return {outcome: "failure", error};
}

export async function runAudited<R extends ActionResult>(audit: AuditMetadata["audit"], actor: AuditActor, input: unknown, next: () => Promise<R>): Promise<R> {
    if (!audit) return next();
    const spec = audit.target;
    const type = typeof spec?.type === "function" ? attempt(() => (spec.type as (value: unknown) => AuditTargetType | undefined)(input)) : spec?.type;
    const explicitIds = toIds(attempt(() => spec?.id?.(input)));
    const inputIds = explicitIds.length > 0 || spec?.id || spec?.idFromResult || type !== "user" || !actor.id ? explicitIds : [actor.id];
    const store = {denied: false};
    return auditAttempt({
        code: audit.code,
        type,
        inputIds,
        organizationId: attempt(() => spec?.organizationId?.(input)) ?? null,
        inputData: attempt(() => audit.input?.(input)),
        actor,
        context: await actionContext(),
        run: () => deniedStore.run(store, next),
        resultIds: (result) => toIds(attempt(() => spec?.idFromResult?.(result.data))),
        outcome: (result) => outcomeOf(result, store.denied),
    });
}

export async function recordRefusedSession(user: AuditUser | null): Promise<void> {
    await recordAudit({code: 1080, outcome: "denied", actor: userActor(user), context: await actionContext()});
}
