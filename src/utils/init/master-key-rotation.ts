import {access, chmod, constants, copyFile, open, readFile, rename, unlink} from "node:fs/promises";
import path from "node:path";
import {eq, isNotNull, isNull, and} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {env} from "@/env.mjs";
import {logger} from "@/lib/logger";
import {getOrCreateMasterKey} from "@/utils/rsa-keys";
import {buildCredentialKeyring, reencryptStoredConfigs} from "@/features/database/utils/credential-cipher";
import {rotationStep} from "@/utils/master-key-rotation.plan";
import {recordSystemEvent} from "@/features/audit/system";

const log = logger.child({module: "init/master-key-rotation"});

const exists = (file: string) => access(file).then(() => true, () => false);

async function readOptional(file: string): Promise<Buffer | undefined> {
    return readFile(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
    });
}

async function syncToDisk(target: string) {
    const handle = await open(target, "r");
    try {
        await handle.sync();
    } catch (error) {
        if (!["EINVAL", "EISDIR", "EPERM", "EBADF"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    } finally {
        await handle.close();
    }
}

export async function rotateMasterKeyIfRequested(): Promise<void> {
    const dir = path.join(env.PRIVATE_PATH ?? path.join(process.cwd(), "private"), "keys");
    const files = {
        master: path.join(dir, "master_key.bin"),
        next: path.join(dir, "master_key.next.bin"),
        legacy: path.join(dir, "legacy_master_key.bin"),
        flag: path.join(dir, "rotate_master_key"),
    };
    const legacyAgents = await db
        .select({id: drizzleDb.schemas.agent.id, name: drizzleDb.schemas.agent.name})
        .from(drizzleDb.schemas.agent)
        .where(and(eq(drizzleDb.schemas.agent.keyGeneration, 0), isNull(drizzleDb.schemas.agent.deletedAt)));
    const step = rotationStep({
        flag: await exists(files.flag),
        next: await exists(files.next),
        legacy: await exists(files.legacy),
        legacyAgents,
    });
    if (step === "idle") return;
    if (step === "blocked") {
        log.error({legacyAgents: legacyAgents.map((agent) => agent.name)}, "Master key rotation requested but legacy agents remain; regenerate them first");
        return;
    }

    const legacy = await readOptional(files.legacy);
    if (legacy && legacy.length !== 32) {
        throw new Error("legacy_master_key.bin is not a 32-byte key; restore it from backup before rotating");
    }
    const next = await getOrCreateMasterKey(files.next);
    await syncToDisk(files.next);
    await syncToDisk(dir);
    const keyring = buildCredentialKeyring({
        current: await readFile(files.master),
        legacy,
        next,
    });
    const failed = await db.transaction(async (tx) => {
        const rows = await tx
            .select({id: drizzleDb.schemas.database.id, config: drizzleDb.schemas.database.config})
            .from(drizzleDb.schemas.database)
            .where(isNotNull(drizzleDb.schemas.database.config));
        const result = reencryptStoredConfigs(rows, keyring);
        for (const row of result.updated) {
            await tx.update(drizzleDb.schemas.database).set({config: row.config}).where(eq(drizzleDb.schemas.database.id, row.id));
        }
        return result.failed;
    });
    if (failed.length > 0) {
        log.error({databaseIds: failed}, "Stored credentials unreadable with the known keys; left unchanged");
    }
    log.info("Stored credentials re-encrypted with the next master key");

    if (!legacy) {
        await copyFile(files.master, files.legacy, constants.COPYFILE_EXCL);
        await chmod(files.legacy, 0o600);
        await syncToDisk(files.legacy);
        await syncToDisk(dir);
    }
    await rename(files.next, files.master);
    await syncToDisk(dir);
    await unlink(files.flag).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
    });
    log.warn("Master key rotated; legacy backups are read with legacy_master_key.bin");
    await recordSystemEvent(7112);
}
