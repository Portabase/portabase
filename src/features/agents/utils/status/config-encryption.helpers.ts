import {logger} from "@/lib/logger";
import {encryptJsonGcm, isAgentVersionAtLeast, MIN_AGENT_VERSION_DB_CONFIG} from "@/utils/status-crypto";
import {type CredentialKeyring, decryptConfigSecretsInPlace} from "@/features/database/utils/credential-crypto";

const log = logger.child({module: "api/agent/status/config-encryption"});

export function applyConfigEncryption(
    entry: Record<string, any>,
    version: string | undefined,
    keyring: CredentialKeyring | null,
    agentKey: Buffer | null,
    agentId: string,
): void {
    if (entry.config == null) return;

    if (!keyring || !agentKey || !isAgentVersionAtLeast(version, MIN_AGENT_VERSION_DB_CONFIG)) {
        if (!keyring || !agentKey) {
            log.error({name: "applyConfigEncryption", agentId}, "Key unavailable; config withheld");
        }
        delete entry.config;
        return;
    }

    try {
        decryptConfigSecretsInPlace(entry.config, keyring);
        entry.config_ciphertext = encryptJsonGcm(entry.config, agentKey);
        entry.config_encrypted = true;
        delete entry.config;
    } catch (err) {
        log.error({error: err, name: "applyConfigEncryption", agentId}, "Config encryption failed; config withheld");
        delete entry.config;
    }
}
