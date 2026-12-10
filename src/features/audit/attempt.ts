import "server-only";
import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {finishAttempt, startAttempt} from "@/features/audit/record";
import {resolveTargets, type ResolvedTarget} from "@/features/audit/snapshot";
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

export type AttemptHandle = BeginOptions & {attemptId: string | null; before: ResolvedTarget[]};

export type EndOptions = {
    outcome: AuditOutcome;
    error?: string;
    resultIds?: string[];
    code?: number;
    actor?: AuditActor;
};

const tracksChanges = (code: number) => /(updated|changed)$/.test(AUDIT_CATALOG[code]?.key ?? "");

export async function beginAttempt(options: BeginOptions): Promise<AttemptHandle> {
    const {code, type, inputIds, actor, context, inputData} = options;
    const before = type && inputIds.length > 0 ? await resolveSafely(type, inputIds) : [];
    const description = describeTargets(type, inputIds, before);
    const attemptId = await startAttempt({
        code,
        actor,
        context,
        organizationId: options.organizationId ?? before.find((item) => item.organizationId)?.organizationId ?? null,
        target: description.target,
        data: {...description.data, ...(inputData ? {input: inputData} : {})},
    });
    return {...options, attemptId, before};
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
    const diff = tracksChanges(handle.code) && before[0] && after[0] && after !== before ? diffSnapshots(before[0].snapshot, after[0].snapshot) : {};
    await finishAttempt(handle.attemptId, {
        code,
        outcome: options.outcome,
        actor: options.actor ?? handle.actor,
        context: handle.context,
        organizationId: handle.organizationId ?? [...after, ...before].find((item) => item.organizationId)?.organizationId ?? null,
        target: description.target,
        data: {
            ...description.data,
            ...(inputData ? {input: inputData} : {}),
            ...(Object.keys(diff).length > 0 ? {changes: diff} : {}),
            ...(options.error ? {error: options.error} : {}),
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
    const result = await options.run();
    let resultIds: string[] = [];
    try {
        resultIds = options.resultIds ? await options.resultIds(result) : [];
    } catch {
        resultIds = [];
    }
    await endAttempt(handle, {...options.outcome(result), resultIds});
    return result;
}
