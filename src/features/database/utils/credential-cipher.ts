import crypto from "node:crypto";
import type {EDbmsSchema} from "@/db/schema/types";
import {DB_SECRET_FIELDS, MASKED_SECRET} from "./credential-fields";

const VERSION = 1 as const;
const ORIGINAL_KID = "credentials-v1";

export type CredentialKeyring = {
    encryptKey: Buffer;
    encryptKid: string;
    keyFor(kid: string): Buffer | undefined;
};

export function credentialKid(key: Buffer): string {
    return `credentials:${crypto.createHash("sha256").update(key).digest("hex").slice(0, 8)}`;
}

export function buildCredentialKeyring({current, legacy, next}: {current: Buffer; legacy?: Buffer; next?: Buffer}): CredentialKeyring {
    const encryptKey = next ?? current;
    const encryptKid = next ? credentialKid(next) : legacy ? credentialKid(current) : ORIGINAL_KID;
    const keys = [current, next, legacy].filter((key): key is Buffer => key !== undefined);
    return {
        encryptKey,
        encryptKid,
        keyFor(kid) {
            if (kid === ORIGINAL_KID) return legacy ?? current;
            return keys.find((key) => credentialKid(key) === kid);
        },
    };
}

export type EncryptedSecret = {
    __encrypted: true;
    version: number;
    kid: string;
    iv: string;
    ciphertext: string;
    tag: string;
};

export function isEncryptedSecret(v: unknown): v is EncryptedSecret {
    if (typeof v !== "object" || v === null) return false;
    const o = v as Record<string, unknown>;
    return (
        o.__encrypted === true &&
        typeof o.iv === "string" &&
        typeof o.ciphertext === "string" &&
        typeof o.tag === "string"
    );
}

export function encryptSecret(plaintext: string, keyring: CredentialKeyring): EncryptedSecret {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", keyring.encryptKey, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
        __encrypted: true,
        version: VERSION,
        kid: keyring.encryptKid,
        iv: iv.toString("base64"),
        ciphertext: ciphertext.toString("base64"),
        tag: tag.toString("base64"),
    };
}

export function decryptSecret(env: EncryptedSecret, keyring: CredentialKeyring): string {
    const key = keyring.keyFor(env.kid);
    if (!key) {
        throw new Error(`Unknown credential key id: ${env.kid}`);
    }
    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        key,
        Buffer.from(env.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(env.tag, "base64"));
    const plaintext = Buffer.concat([
        decipher.update(Buffer.from(env.ciphertext, "base64")),
        decipher.final(),
    ]);
    return plaintext.toString("utf8");
}

type Config = Record<string, unknown> | null | undefined;

export function encryptConfigSecrets(
    dbms: EDbmsSchema,
    nextConfig: Config,
    prevConfig: Config,
    keyring: CredentialKeyring,
): Config {
    if (!nextConfig) return nextConfig;
    const secretFields = DB_SECRET_FIELDS[dbms] ?? [];
    if (secretFields.length === 0) return nextConfig;

    const out: Record<string, unknown> = {...nextConfig};
    for (const field of secretFields) {
        const value = out[field];

        if (value === MASKED_SECRET) {
            const prev = prevConfig?.[field];
            if (prev === undefined) delete out[field];
            else out[field] = prev;
            continue;
        }
        if (isEncryptedSecret(value)) continue;
        if (typeof value === "string" && value.length > 0) {
            out[field] = encryptSecret(value, keyring);
        }
    }
    return out;
}

export function decryptConfigSecretsInPlace(
    config: Record<string, unknown>,
    keyring: CredentialKeyring,
): void {
    for (const key of Object.keys(config)) {
        const value = config[key];
        if (isEncryptedSecret(value)) {
            config[key] = decryptSecret(value, keyring);
        }
    }
}

export function reencryptConfigSecrets(config: Record<string, unknown>, keyring: CredentialKeyring): boolean {
    let changed = false;
    for (const key of Object.keys(config)) {
        const value = config[key];
        if (isEncryptedSecret(value) && value.kid !== keyring.encryptKid) {
            config[key] = encryptSecret(decryptSecret(value, keyring), keyring);
            changed = true;
        }
    }
    return changed;
}

export function reencryptStoredConfigs<Row extends {id: string; config: unknown}>(
    rows: Row[],
    keyring: CredentialKeyring,
): {updated: (Row & {config: Record<string, unknown>})[]; failed: string[]} {
    const updated: (Row & {config: Record<string, unknown>})[] = [];
    const failed: string[] = [];
    for (const row of rows) {
        const config = {...(row.config as Record<string, unknown>)};
        try {
            if (reencryptConfigSecrets(config, keyring)) updated.push({...row, config});
        } catch {
            failed.push(row.id);
        }
    }
    return {updated, failed};
}
