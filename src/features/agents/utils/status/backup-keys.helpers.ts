import {logger} from "@/lib/logger";
import type {Agent} from "@/db/schema/08_agent";
import {getAgentKey, getDatabaseBackupKey} from "@/features/agents/utils/keys.server";
import {buildBackupKeysPayload, encryptJsonGcm, isAgentVersionAtLeast} from "@/utils/status-crypto";
import {MIN_AGENT_VERSION_BACKUP_KEY} from "@/features/agents/utils/version";

const log = logger.child({module: "api/agent/status/backup-keys"});

export async function applyBackupKeys(
    entry: Record<string, unknown>,
    version: string | undefined,
    agent: Pick<Agent, "id" | "keyGeneration">,
    agentKey: Buffer | null,
    generatedId: string | null,
): Promise<void> {
    if (!agentKey || !generatedId || !isAgentVersionAtLeast(version, MIN_AGENT_VERSION_BACKUP_KEY)) return;
    try {
        const previousAgentKeys = await Promise.all(
            Array.from({length: agent.keyGeneration}, (_, generation) => getAgentKey(agent, generation)),
        );
        const payload = buildBackupKeysPayload(await getDatabaseBackupKey(generatedId), previousAgentKeys, generatedId);
        entry.keys_ciphertext = encryptJsonGcm(payload, agentKey);
    } catch (err) {
        log.error({error: err, name: "applyBackupKeys", agentId: agent.id}, "Backup keys unavailable; agent keeps its edge key");
    }
}
