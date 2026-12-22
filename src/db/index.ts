import {drizzle} from "drizzle-orm/node-postgres";

import * as settings from "./schema/01_setting";
import * as user from "./schema/02_user";
import * as organisation from "./schema/03_organization";
import * as invitation from "./schema/04_member";
import * as member from "./schema/05_invitation";
import * as project from "./schema/06_project";
import * as agent from "./schema/08_agent";
import * as database from "./schema/07_database";
import * as notificationChannel from "./schema/09_notification-channel";
import * as organizationNotificationChannel from "./schema/09_notification-channel";
import * as alertPolicy from "./schema/10_alert-policy";
import * as storageChannel from "./schema/12_storage-channel";
import * as storagePolicy from "@/db/schema/13_storage-policy";
import * as backupStorage from "@/db/schema/14_storage-backup";
import * as healthcheckLog from "@/db/schema/15_healthcheck-log";
import * as apiKey from "@/db/schema/16_apikey";
import * as jobLog from "@/db/schema/17_job-log";
import * as auditEvent from "@/db/schema/18_audit-event";
import * as logArchive from "@/db/schema/19_log-archive";

const log = logger.child({module: "db"});


import {Pool} from "pg";

// Do not delete
import dotenv from "dotenv";
import {readMigrationFiles} from "drizzle-orm/migrator";
import {PgDialect} from "drizzle-orm/pg-core";
import {sql} from "drizzle-orm";
import {logger} from "@/lib/logger";
import {getOidcProviders} from "@/lib/auth/oidc";

dotenv.config({
    quiet: true,
    path: ".env",
});

const poolConfig = {
    connectionString: process.env.DATABASE_URL!,
    options: "-c TimeZone=UTC0",
};

const pool = new Pool(poolConfig);

export const schemas = {
    ...settings,
    ...user,
    ...organisation,
    ...invitation,
    ...member,
    ...project,
    ...agent,
    ...database,
    ...notificationChannel,
    ...organizationNotificationChannel,
    ...alertPolicy,
    ...storageChannel,
    ...storagePolicy,
    ...backupStorage,
    ...healthcheckLog,
    ...apiKey,
    ...jobLog,
    ...auditEvent,
    ...logArchive
};

export const db = drizzle({
    client: pool,
    // logger: process.env.NODE_ENV != 'production',
    schema: schemas,

});

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const MIGRATIONS = {migrationsFolder: "./src/db/migrations"};
const MIGRATION_0112_USING_ENUM_VALUES_OF_0091_AND_0093 = 1797231522669;

async function applyMigrations(database: ReturnType<typeof drizzle>) {
    const migrations = readMigrationFiles(MIGRATIONS);
    const beforeEnumUse = migrations.filter(({folderMillis}) => folderMillis < MIGRATION_0112_USING_ENUM_VALUES_OF_0091_AND_0093);
    for (const committedTogether of [beforeEnumUse, migrations]) {
        await new PgDialect().migrate(committedTogether, database._.session, MIGRATIONS);
    }
}

export async function makeMigration() {
    if (process.env.NODE_ENV != "development") {
        const pool = new Pool(poolConfig);

        const database = drizzle({client: pool});

        log.info("Running migrations...");
        try {
            await applyMigrations(database);
            log.info("Migrations applied successfully.");
        } catch (error) {
            log.fatal({error}, "Database migration failed: Portabase cannot start. The failed changes were rolled back. Fix the cause and restart: the migration resumes where it stopped. To return to a previous version, restore the database from its backup.");
        }

        await repairSsoAccountIssuers(database);
    }
}


async function repairSsoAccountIssuers(database: ReturnType<typeof drizzle>) {
    const oidcProviders = getOidcProviders();

    for (const provider of oidcProviders) {
        const issuer = provider.issuerUrl?.trim();

        if (!issuer) {
            log.warn(
                {providerId: provider.id},
                "Skipping SSO account issuer repair: provider has no configured issuerUrl",
            );
            continue;
        }

        try {
            const result = await database.execute(sql`
                UPDATE "account"
                SET "issuer" = ${issuer}, "updated_at" = now()
                WHERE "provider_id" = ${provider.id}
                  AND (
                    "issuer" IS NULL
                    OR "issuer" = ${"local:oauth:" + provider.id}
                  )
            `);

            if (result.rowCount && result.rowCount > 0) {
                log.info(
                    {providerId: provider.id, issuer, repaired: result.rowCount},
                    "Repaired SSO account issuers",
                );
            }
        } catch (error) {
            log.error(
                {error, providerId: provider.id},
                "Failed to repair SSO account issuers",
            );
        }
    }
}
