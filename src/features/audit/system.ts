import "server-only";
import {recordAudit} from "@/features/audit/record";
import {resolveTargets} from "@/features/audit/snapshot";
import type {AuditActor, AuditOutcome, AuditTargetType} from "@/features/audit/types";

export const SYSTEM_ACTOR: AuditActor = {type: "system", label: "system"};

export function agentActor(agent: {id: string; name: string}): AuditActor {
    return {type: "agent", id: agent.id, label: agent.name};
}

type SystemEventOptions = {
    actor?: AuditActor;
    outcome?: AuditOutcome;
    target?: {type: AuditTargetType; id: string};
    data?: Record<string, unknown>;
};

export async function recordSystemEvent(code: number, options: SystemEventOptions = {}): Promise<void> {
    const actor = options.actor ?? SYSTEM_ACTOR;
    const [resolved] = options.target ? await resolveTargets(options.target.type, [options.target.id]).catch(() => []) : [];
    await recordAudit({
        code,
        outcome: options.outcome ?? "success",
        actor,
        context: {source: actor.type === "agent" ? "agent" : "system"},
        organizationId: resolved?.organizationId ?? null,
        target: options.target ? {...options.target, label: resolved?.label ?? null} : null,
        data: {...(resolved ? {target: resolved.snapshot} : {}), ...options.data},
    });
}
