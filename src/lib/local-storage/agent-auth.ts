import "server-only";
import {timingSafeEqual} from "node:crypto";
import {and, eq, isNull} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {logger} from "@/lib/logger";
import {getAgentKey, getMasterServerKeyContent} from "@/features/agents/utils/keys.server";
import {LOCAL_STORAGE_USER, localStorageCredential, parseStoragePath, staysInFolder} from "@/lib/local-storage/credential";

const log = logger.child({module: "lib/local-storage/agent-auth"});

const CACHE_TTL_MS = 60_000;
const expectedByGeneratedId = new Map<string, {agentId: string; pass: string; expiresAt: number}>();

export function clearLocalStorageAuth(agentId?: string): void {
    for (const [generatedId, entry] of expectedByGeneratedId) {
        if (!agentId || entry.agentId === agentId) expectedByGeneratedId.delete(generatedId);
    }
}

async function expectedCredential(generatedId: string) {
    const cached = expectedByGeneratedId.get(generatedId);
    if (cached && cached.expiresAt > Date.now()) return cached;
    const row = await db.query.database.findFirst({
        where: and(
            eq(drizzleDb.schemas.database.agentDatabaseId, generatedId),
            isNull(drizzleDb.schemas.database.deletedAt),
        ),
        columns: {id: true},
        with: {agent: {columns: {id: true, keyGeneration: true, isArchived: true}}},
    });
    if (!row?.agent || row.agent.isArchived) {
        expectedByGeneratedId.delete(generatedId);
        return null;
    }
    const entry = {
        agentId: row.agent.id,
        pass: localStorageCredential(await getAgentKey(row.agent)).pass,
        expiresAt: Date.now() + CACHE_TTL_MS,
    };
    expectedByGeneratedId.set(generatedId, entry);
    return entry;
}

function basicCredential(authorization: string | null): {user: string; pass: string} | null {
    const encoded = authorization?.match(/^Basic\s+(\S+)$/i)?.[1];
    if (!encoded) return null;
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    return separator < 0 ? null : {user: decoded.slice(0, separator), pass: decoded.slice(separator + 1)};
}

export async function authorizeLocalStorage(authorization: string | null, uri: string, destination: string | null): Promise<string | null> {
    const target = parseStoragePath(uri);
    if (!target) {
        log.warn({uri}, "Local storage request outside a database path refused");
        return null;
    }
    if (destination && !staysInFolder(target, destination)) {
        log.warn({uri}, "Local storage request to another folder refused");
        return null;
    }
    const given = basicCredential(authorization);
    if (!given || given.user !== LOCAL_STORAGE_USER) return null;
    const expected = await expectedCredential(target.generatedId);
    if (!expected) return null;
    const givenPass = Buffer.from(given.pass);
    const expectedPass = Buffer.from(expected.pass);
    if (givenPass.length !== expectedPass.length || !timingSafeEqual(givenPass, expectedPass)) return null;
    const internal = localStorageCredential(await getMasterServerKeyContent());
    return `Basic ${Buffer.from(`${internal.user}:${internal.pass}`).toString("base64")}`;
}
