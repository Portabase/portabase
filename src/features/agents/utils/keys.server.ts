import "server-only";
import fs from "node:fs";
import {env} from "@/env.mjs";
import path from "path";
import type {Agent} from "@/db/schema/08_agent";
import {deriveAgentKey, deriveBackupRoot, deriveDatabaseBackupKey, type KeyRef} from "@/utils/status-crypto";
import {buildCredentialKeyring, type CredentialKeyring} from "@/features/database/utils/credential-cipher";

export const AGENT_ROOT_KEY_FILE = "agent_root_key.bin";
export const LEGACY_MASTER_KEY_FILE = "legacy_master_key.bin";
export const MASTER_KEY_NEXT_FILE = "master_key.next.bin";

export function keyFilePath(file: string): string {
    return path.join(env.PRIVATE_PATH!, "keys", file);
}

function cachedKey(file: string): () => Promise<Buffer> {
    let cached: Promise<Buffer> | null = null;
    return () => {
        cached ??= fs.promises.readFile(keyFilePath(file)).catch((error) => {
            cached = null;
            throw error;
        });
        return cached;
    };
}

export async function getPublicServerKeyContent(): Promise<string> {
    return fs.readFileSync(keyFilePath("server_public.pem"), "utf8");
}

export const getMasterServerKeyContent = cachedKey("master_key.bin");
export const getAgentRootKey = cachedKey(AGENT_ROOT_KEY_FILE);

export async function getAgentKey(agent: Pick<Agent, "id" | "keyGeneration">, generation = agent.keyGeneration): Promise<Buffer> {
    const master = await getMasterServerKeyContent();
    return generation === 0 ? master : deriveAgentKey(await getAgentRootKey(), master, agent.id, generation);
}

export async function getBackupRootKey(): Promise<Buffer> {
    return deriveBackupRoot(await getAgentRootKey());
}

export async function getDatabaseBackupKey(generatedId: string): Promise<Buffer> {
    return deriveDatabaseBackupKey(await getBackupRootKey(), generatedId);
}

export async function resolveKeyRef(ref: KeyRef): Promise<Buffer> {
    if (ref.type === "db") return getDatabaseBackupKey(ref.generatedId);
    if (ref.type === "agent") return getAgentKey({id: ref.agentId, keyGeneration: ref.generation});
    return getMasterServerKeyContent();
}

async function readOptionalKey(file: string): Promise<Buffer | undefined> {
    return fs.promises.readFile(keyFilePath(file)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
    });
}

export async function getCredentialKeyring(): Promise<CredentialKeyring> {
    return buildCredentialKeyring({
        current: await getMasterServerKeyContent(),
        legacy: await readOptionalKey(LEGACY_MASTER_KEY_FILE),
        next: await readOptionalKey(MASTER_KEY_NEXT_FILE),
    });
}
