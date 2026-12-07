import {access} from "node:fs/promises";
import path from "node:path";
import {count, gte} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {env} from "@/env.mjs";
import {logger} from "@/lib/logger";
import {getOrCreateMasterKey} from "@/utils/rsa-keys";

const log = logger.child({module: "init/agent-root-key"});

export async function ensureAgentRootKey() {
    const filePath = path.join(env.PRIVATE_PATH!, "keys", "agent_root_key.bin");
    const exists = await access(filePath).then(() => true, () => false);
    if (!exists) {
        const [isolated] = await db
            .select({total: count()})
            .from(drizzleDb.schemas.agent)
            .where(gte(drizzleDb.schemas.agent.keyGeneration, 1));
        if (isolated.total > 0) {
            log.error({filePath}, "agent_root_key.bin missing while isolated agents exist; restore it from backup");
            return;
        }
    }
    await getOrCreateMasterKey(filePath);
}
