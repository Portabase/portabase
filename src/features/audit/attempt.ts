import "server-only";
import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {failureKeyOf, finishAttempt, startAttempt} from "@/features/audit/record";
import {resolveTargets, type ResolvedTarget} from "@/features/audit/snapshot";
import {inBurst} from "@/features/audit/throttle";
import {type AuditActor, type AuditContext, type AuditOutcome, type AuditTarget, type AuditTargetType, diffSnapshots} from "@/features/audit/types";
import {logger} from "@/lib/logger";

const log = logger.child({module: "audit/attempt"});

export function toIds(value: string | string[] | null | undefined): string[] {
    if (!value) return [];
    return (Array.isArray(value) ? value : [value]).filter((id) => typeof id === "string" && id.length > 0);
}

async function resolveSafely(type: AuditTargetType, ids: string[]): Promise<ResolvedTarget[]> {
    try {
        return await resolveTargets(type, ids);
    } catch (error) {
        log.warn({error, type}, "Audit target not resolved");
        return [];
    }
}

function describeTargets(type: AuditTargetType | undefined, ids: string[], resolved: ResolvedTarget[]): {target: AuditTarget | null; data: Record<string, unknown>} {
    if (!type || ids.length === 0) return {target: null, data: {}};
    if (ids.length === 1) {
        const [single] = resolved;
        return {target: {type, id: ids[0], label: single?.label ?? null}, data: single ? {target: single.snapshot} : {}};
    }
    const labelOf = (id: string) => resolved.find((item) => item.id === id)?.label ?? null;
    return {
        target: {type, id: ids.join(","), label: ids.map((id) => labelOf(id) ?? id).join(", ").slice(0, 500)},
        data: {targets: ids.map((id) => ({id, label: labelOf(id)}))},
    };
}

export type BeginOptions = {
    code: number;
    type?: AuditTargetType;
    inputIds: string[];
    organizationId?: string | null;
    inputData?: Record<string, unknown>;
    actor: AuditActor;
    context: AuditContext;
};

export type AttemptHandle = BeginOptions & {attemptId: string | null; failureKey: string; before: ResolvedTarget[]};

export type EndOptions = {
    outcome: AuditOutcome;
    error?: string;
    resultIds?: string[];
    code?: number;
    actor?: AuditActor;
    data?: Record<string, unknown>;
};

const tracksChanges = (code: number) => code !== 1010 && /(updated|changed|regenerated)$/.test(AUDIT_CATALOG[code]?.key ?? "");

export async function beginAttempt(options: BeginOptions): Promise<AttemptHandle> {
    const {code, type, inputIds, actor, context, inputData} = options;
    const before = type && inputIds.length > 0 ? await resolveSafely(type, inputIds) : [];
    const description = describeTargets(type, inputIds, before);
    const failureKey = failureKeyOf(actor, context, code, type, inputIds, inputData);
    const attemptId = inBurst(failureKey) ? null : await startAttempt({
        code,
        actor,
        context,
        organizationId: before.find((item) => item.organizationId)?.organizationId ?? options.organizationId ?? null,
        target: description.target,
        data: {...description.data, ...(inputData ? {input: inputData} : {})},
    });
    return {...options, attemptId, failureKey, before};
}

export async function endAttempt(handle: AttemptHandle, options: EndOptions): Promise<void> {
    const {type, inputIds, before, inputData} = handle;
    const code = options.code ?? handle.code;
    const resultIds = options.resultIds ?? [];
    const ids = resultIds.length > 0 ? resultIds : inputIds;
    const after = type && resultIds.length > 0
        ? await resolveSafely(type, resultIds)
        : type && tracksChanges(handle.code) && inputIds.length === 1 ? await resolveSafely(type, inputIds) : before;
    const description = describeTargets(type, ids, after.length > 0 ? after : before);
    const compared = tracksChanges(handle.code) && Boolean(before[0] && after[0]) && after !== before;
    const changes = compared
        ? diffSnapshots(
            {...before[0]?.snapshot, ...before[0]?.sensitive},
            {...after[0]?.snapshot, ...after[0]?.sensitive},
            [...new Set([...Object.keys(before[0]?.sensitive ?? {}), ...Object.keys(after[0]?.sensitive ?? {})])],
        )
        : {};
    await finishAttempt(handle.attemptId, handle.failureKey, {
        code,
        outcome: options.outcome,
        actor: options.actor ?? handle.actor,
        context: handle.context,
        organizationId: [...after, ...before].find((item) => item.organizationId)?.organizationId ?? handle.organizationId ?? null,
        target: description.target,
        data: {
            ...description.data,
            ...(inputData ? {input: inputData} : {}),
            ...(Object.keys(changes).length > 0 ? {changes} : {}),
            ...(compared && Object.keys(changes).length === 0 && options.outcome === "success" ? {unchanged: true} : {}),
            ...(options.error ? {error: options.error} : {}),
            ...options.data,
        },
    });
}

export type AttemptOptions<T> = BeginOptions & {
    run: () => Promise<T>;
    resultIds?: (result: T) => Promise<string[]> | string[];
    outcome: (result: T) => {outcome: AuditOutcome; error?: string};
};

export async function auditAttempt<T>(options: AttemptOptions<T>): Promise<T> {
    const handle = await beginAttempt(options);
    let result: T;
    try {
        result = await options.run();
    } catch (error) {
        await endAttempt(handle, {outcome: "failure", error: error instanceof Error ? error.message : String(error)});
        throw error;
    }
    let resultIds: string[] = [];
    try {
        resultIds = options.resultIds ? await options.resultIds(result) : [];
    } catch {
        resultIds = [];
    }
    await endAttempt(handle, {...options.outcome(result), resultIds});
    return result;
}
