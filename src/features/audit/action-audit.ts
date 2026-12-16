import "server-only";
import {AsyncLocalStorage} from "node:async_hooks";
import {headers} from "next/headers";
import {z} from "zod";
import {auditAttempt, toIds} from "@/features/audit/attempt";
import {failureKeyOf, recordFailure} from "@/features/audit/record";
import {type AuditActor, type AuditContext, type AuditTargetType, readSafely, requestContext} from "@/features/audit/types";
import {actionOutcome} from "@/features/audit/outcome";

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

export async function runAudited<R extends ActionResult>(audit: AuditMetadata["audit"], actor: AuditActor, input: unknown, next: () => Promise<R>): Promise<R> {
    if (!audit) return next();
    const targetSpec = audit.target;
    const type = typeof targetSpec?.type === "function"
        ? readSafely(() => (targetSpec.type as (value: unknown) => AuditTargetType | undefined)(input))
        : targetSpec?.type;
    const explicitIds = toIds(readSafely(() => targetSpec?.id?.(input)));
    const actsOnOwnAccount = explicitIds.length === 0 && !targetSpec?.id && !targetSpec?.idFromResult && type === "user" && Boolean(actor.id);
    const refusal = {denied: false};
    return auditAttempt({
        code: audit.code,
        type,
        inputIds: actsOnOwnAccount && actor.id ? [actor.id] : explicitIds,
        organizationId: readSafely(() => targetSpec?.organizationId?.(input)) ?? null,
        inputData: readSafely(() => audit.input?.(input)),
        actor,
        context: await actionContext(),
        run: () => deniedStore.run(refusal, next),
        resultIds: (result) => toIds(readSafely(() => targetSpec?.idFromResult?.(result.data))),
        outcome: (result) => actionOutcome(result, refusal.denied),
    });
}

export async function recordRefusedSession(user: AuditUser | null): Promise<void> {
    const actor = userActor(user);
    const context = await actionContext();
    await recordFailure(failureKeyOf(actor, context, 1080), {code: 1080, outcome: "denied", actor, context});
}
