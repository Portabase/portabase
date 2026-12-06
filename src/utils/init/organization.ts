import {db} from "@/db";
import * as drizzleDb from "@/db";
import {logger} from "@/lib/logger";

const log = logger.child({module: "init/organization"});

export async function createDefaultOrganization() {
    const defaultOrganizationConf = {
        slug: "default",
        name: "Default Organization",
        createdAt: new Date(),
    };

    const [existing] = await db
        .select({id: drizzleDb.schemas.organization.id})
        .from(drizzleDb.schemas.organization)
        .limit(1);

    if (!existing) {
        log.info("==== Creating default Organization... ====");
        await db
            .insert(drizzleDb.schemas.organization)
            .values(defaultOrganizationConf);
    }
}