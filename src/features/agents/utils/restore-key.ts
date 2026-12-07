import {isAgentVersionAtLeast, type KeyRef, parseEncryptionKey} from "@/utils/status-crypto";
import {MIN_AGENT_VERSION_BACKUP_KEY} from "@/features/agents/utils/version";

export type RestoreKey = {kind: "none"} | {kind: "send"; ref: KeyRef} | {kind: "refuse"; reason: string};

const TOO_OLD = `Agent too old to restore this backup (needs ${MIN_AGENT_VERSION_BACKUP_KEY} or later).`;

export function restoreKeyFor(
    row: {path: string | null; encryptionKey: string | null},
    backup: {migrated: boolean | null; imported: boolean | null},
    agent: {id: string; keyGeneration: number; version: string | null | undefined},
): RestoreKey {
    if (!row.path?.endsWith(".enc")) return {kind: "none"};
    const ref = parseEncryptionKey(row.encryptionKey);
    if (ref.type === "master") {
        if (agent.keyGeneration === 0) return {kind: "none"};
        if (backup.migrated || backup.imported) {
            return {kind: "refuse", reason: "This backup is encrypted with the legacy shared key. Decrypt it with the CLI, then import it."};
        }
    }
    if (ref.type === "agent") {
        if (ref.agentId !== agent.id) {
            return {kind: "refuse", reason: "This backup is encrypted with another agent's key. Decrypt it with the CLI using that agent's edge key, then import it."};
        }
        if (ref.generation === agent.keyGeneration) return {kind: "none"};
    }
    if (!isAgentVersionAtLeast(agent.version ?? undefined, MIN_AGENT_VERSION_BACKUP_KEY)) return {kind: "refuse", reason: TOO_OLD};
    return {kind: "send", ref};
}
