import {access, chmod, constants, copyFile, readFile, rename, unlink} from "node:fs/promises";
import path from "node:path";
import {eq, isNotNull, isNull, and} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {env} from "@/env.mjs";
import {logger} from "@/lib/logger";
import {getOrCreateMasterKey} from "@/utils/rsa-keys";
import {buildCredentialKeyring, reencryptConfigSecrets} from "@/features/database/utils/credential-cipher";
import {rotationStep} from "@/utils/master-key-rotation.plan";

const log = logger.child({module: "init/master-key-rotation"});

const exists = (file: string) => access(file).then(() => true, () => false);

async function readOptional(file: string): Promise<Buffer | undefined> {
    return readFile(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
    });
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

    const next = await getOrCreateMasterKey(files.next);
    const keyring = buildCredentialKeyring({
        current: await readFile(files.master),
        legacy: await readOptional(files.legacy),
        next,
    });
    await db.transaction(async (tx) => {
        const rows = await tx
            .select({id: drizzleDb.schemas.database.id, config: drizzleDb.schemas.database.config})
            .from(drizzleDb.schemas.database)
            .where(isNotNull(drizzleDb.schemas.database.config));
        for (const row of rows) {
            const config = {...(row.config as Record<string, unknown>)};
            if (reencryptConfigSecrets(config, keyring)) {
                await tx.update(drizzleDb.schemas.database).set({config}).where(eq(drizzleDb.schemas.database.id, row.id));
            }
        }
    });
    log.info("Stored credentials re-encrypted with the next master key");

    if (!(await exists(files.legacy))) {
        await copyFile(files.master, files.legacy, constants.COPYFILE_EXCL);
        await chmod(files.legacy, 0o600);
    }
    await rename(files.next, files.master);
    await unlink(files.flag).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
    });
    log.warn("Master key rotated; legacy backups are read with legacy_master_key.bin");
}
