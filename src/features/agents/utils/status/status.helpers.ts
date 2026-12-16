import {NextResponse} from "next/server";
import {Body} from "@/features/agents/types";
import {Agent} from "@/db/schema/08_agent";
import {DatabaseWith} from "@/db/schema/07_database";
import * as drizzleDb from "@/db";
import {db as dbClient} from "@/db";
import {and, eq, inArray, desc, sql, isNull, isNotNull} from "drizzle-orm";
import {dbmsEnumSchema, EDbmsSchema} from "@/db/schema/types";
import {withUpdatedAt} from "@/db/utils";
import {Setting} from "@/db/schema/01_setting";
import {logger} from "@/lib/logger";
import {isUUID} from "@/utils/text";
import {getAgentKey, getCredentialKeyring} from "@/features/agents/utils/keys.server";
import type {CredentialKeyring} from "@/features/database/utils/credential-cipher";
import {applyBackupKeys} from "./backup-keys.helpers";
import {getDatabaseStorageChannels, PingDatabaseStorageChannels} from "./storage-channels.helpers";
import {applyStorageEncryption} from "./storage-encryption.helpers";
import {applyConfigEncryption} from "./config-encryption.helpers";
import {isAgentVersionAtLeast, MIN_AGENT_VERSION_DB_CONFIG} from "@/utils/status-crypto";
import {prepareRestoration} from "./restoration.helpers";
import {resolveBackupCron, resolveEncryptionSource} from "@/features/database/utils/policy-resolution";
import {agentSupportsPhysical, MIN_PHYSICAL_AGENT_VERSION} from "@/features/agents/utils/version";
import {engineFromWire, hasBackupMethod, resolveMethodConflict, withMethod} from "@/features/database/utils/backup-method";
import {loadLogStreams, logStreamAction, syncLogStream, StoredLogStream} from "./log-stream.helpers";
import {syncSourceHealth} from "./source-health";
import {agentActor, recordSystemEvent} from "@/features/audit/system";

const log = logger.child({module: "api/agent/status/helpers"});

export async function handleDatabases(body: Body, agent: Agent, lastContact: Date, settings: Setting) {
    const databasesResponse = [];

    let keyring: CredentialKeyring | null = null;
    let agentKey: Buffer | null = null;
    try {
        keyring = await getCredentialKeyring();
        agentKey = await getAgentKey(agent);
    } catch {
        log.error({name: "handleDatabases"}, "Master or agent key unavailable; storages withheld");
    }

    const isPhysicalUnsupported = (database: DatabaseWith) => database.backupEngine === "physical" && !agentSupportsPhysical(body.version);

    const formatDatabase = (database: DatabaseWith, backupAction: boolean, restoreAction: boolean, UrlBackup: string | null, storages: PingDatabaseStorageChannels[], urlMeta: string | null, backupSize: number | null, cron: string | null, logStreamData?: ReturnType<typeof logStreamAction>) => {
        const rawConfig = database.deletedAt ? null : database.config;
        const config =
            rawConfig == null
                ? null
                : {
                    name: database.name,
                    type: database.dbms,
                    ...(database.backupEngine === "physical" ? withMethod(rawConfig, "physical") : rawConfig),
                    generated_id: database.agentDatabaseId,
                };

        const physicalUnsupported = isPhysicalUnsupported(database);
        if (physicalUnsupported) {
            log.warn({name: "handleDatabases", databaseId: database.id, agentVersion: body.version}, "agent too old for physical backups");
        }

        return {
            generatedId: database.agentDatabaseId,
            dbms: database.dbms,
            storages: storages,
            encrypt: resolveEncryptionSource({
                system: settings.encryption,
                organization: database.project?.organization?.encryption,
                project: database.project?.encryption,
                database: database.encryption,
            }) !== null,
            data: {
                backup: {action: physicalUnsupported ? false : backupAction, cron: physicalUnsupported ? null : cron, engine: database.backupEngine},
                restore: {action: restoreAction, file: UrlBackup, metaFile: urlMeta, size: backupSize},
                ...(logStreamData && {logStream: logStreamData}),
            },
            config,
        };
    };

    let storedLogStreams: Map<string, StoredLogStream> | null = null;
    try {
        storedLogStreams = await loadLogStreams(agent.id, body.version, body.databases);
    } catch (error) {
        log.error({error, name: "handleDatabases"}, "Failed to load log streams; log stream actions withheld");
    }

    for (const db of body.databases) {

        const existingDatabase = await dbClient.query.database.findFirst({
            where: and(
                eq(drizzleDb.schemas.database.agentDatabaseId, db.generatedId),
                eq(drizzleDb.schemas.database.agentId, agent.id),
                isNull(drizzleDb.schemas.database.deletedAt),
            ),
            with: {
                project: {with: {organization: {columns: {encryption: true}}}}
            }
        });

        let backupAction: boolean = false
        let restoreAction: boolean = false
        let urlBackup: string | null = null;
        let urlMeta: string | null = null
        let backupSize: number | null = null
        let enginePayload: Record<string, unknown> | null = null

        if (!existingDatabase) {
            const foreignDatabase = await dbClient.query.database.findFirst({
                where: and(
                    eq(drizzleDb.schemas.database.agentDatabaseId, db.generatedId),
                    isNull(drizzleDb.schemas.database.deletedAt),
                ),
                columns: {agentId: true},
            });
            if (foreignDatabase) {
                log.warn({
                    name: "handleDatabases",
                    agentId: agent.id,
                    ownerAgentId: foreignDatabase.agentId,
                    generatedId: db.generatedId
                }, "Ignoring agent report of a database owned by another agent");
                continue;
            }

            const [tombstone] = await dbClient
                .update(drizzleDb.schemas.database)
                .set(withUpdatedAt({agentDatabaseId: null}))
                .where(and(
                    eq(drizzleDb.schemas.database.agentDatabaseId, db.generatedId),
                    isNotNull(drizzleDb.schemas.database.deletedAt),
                ))
                .returning({id: drizzleDb.schemas.database.id});
            if (tombstone) {
                log.info({
                    name: "handleDatabases",
                    generatedId: db.generatedId
                }, "Ignoring agent report of a database deleted from the dashboard");
                continue;
            }

            if (!isUUID(db.generatedId)) {
                return NextResponse.json(
                    {error: "generatedId is not a valid uuid"},
                    {status: 500}
                );
            }
            if (!dbmsEnumSchema.safeParse(db.dbms).success) {
                log.error({name: "handleDatabases"}, `Database type not available: ${db.dbms}`);
                continue;
            }

            const [databaseCreated] = await dbClient
                .insert(drizzleDb.schemas.database)
                .values({
                    agentId: agent.id,
                    name: db.name,
                    dbms: db.dbms as EDbmsSchema,
                    agentDatabaseId: db.generatedId,
                    lastContact: db.pingStatus ? lastContact : null,
                    healthErrorCount: null,
                    backupEngine: hasBackupMethod(db.dbms) ? (engineFromWire(db.method) ?? "archive") : "archive",
                })
                .returning();

            if (databaseCreated) {
                await recordSystemEvent(5001, {actor: agentActor(agent), target: {type: "database", id: databaseCreated.id}});
                await dbClient
                    .insert(drizzleDb.schemas.healthcheckLog)
                    .values({
                        kind: "database",
                        status: db.pingStatus ? "success" : "failed",
                        objectId: databaseCreated.id,
                        date: lastContact
                    })

                const storages = await getDatabaseStorageChannels(databaseCreated.id)

                const entry = formatDatabase(databaseCreated, backupAction, restoreAction, urlBackup, storages, null, null, databaseCreated.backupPolicy ?? null);
                applyStorageEncryption(entry, body.version, agentKey, agent.id);
                applyConfigEncryption(entry, body.version, keyring, agentKey, agent.id);
                await applyBackupKeys(entry, body.version, agent, agentKey, entry.generatedId);
                databasesResponse.push(entry);
            }
        } else {
            // Sources without a backup method implicitly announce "archive": a files or physical source turned into another dbms conflicts too.
            const methodConflict = resolveMethodConflict(
                existingDatabase.backupEngine,
                hasBackupMethod(db.dbms) ? db.method : "archive",
            );
            if (methodConflict !== existingDatabase.methodConflict) {
                log.warn({name: "handleDatabases", databaseId: existingDatabase.id, announced: methodConflict, stored: existingDatabase.backupEngine}, "backup method conflict changed");
            }

            const isDashboardManaged = existingDatabase.config != null;

            const [databaseUpdated] = await dbClient
                .update(drizzleDb.schemas.database)
                .set(withUpdatedAt({
                    ...(isDashboardManaged ? {} : {name: db.name, dbms: db.dbms as EDbmsSchema}),
                    lastContact: db.pingStatus ? lastContact : existingDatabase.lastContact,
                    healthErrorCount: db.pingStatus ? null : existingDatabase.healthErrorCount,
                    methodConflict,
                }))
                .where(and(
                    eq(drizzleDb.schemas.database.id, existingDatabase.id),
                    eq(drizzleDb.schemas.database.agentId, agent.id),
                ))
                .returning();
            if (!databaseUpdated) continue;


            await dbClient
                .insert(drizzleDb.schemas.healthcheckLog)
                .values({
                    kind: "database",
                    status: db.pingStatus ? "success" : "failed",
                    objectId: databaseUpdated.id,
                    date: lastContact
                })


            const activeBackup = await dbClient.query.backup.findFirst({
                where: and(
                    eq(drizzleDb.schemas.backup.databaseId, databaseUpdated.id),
                    inArray(drizzleDb.schemas.backup.status, ["waiting", "ongoing"])
                ),
                orderBy: [
                    sql`case when
                    ${drizzleDb.schemas.backup.status}
                    =
                    'waiting'
                    then
                    0
                    else
                    1
                    end`,
                    desc(drizzleDb.schemas.backup.createdAt)
                ]
            })

            if (activeBackup && activeBackup.status === "waiting" && !methodConflict) {
                if (isPhysicalUnsupported(databaseUpdated)) {
                    await dbClient
                        .update(drizzleDb.schemas.backup)
                        .set(withUpdatedAt({status: "failed"}))
                        .where(eq(drizzleDb.schemas.backup.id, activeBackup.id));
                    await dbClient
                        .insert(drizzleDb.schemas.jobLog)
                        .values({
                            backupId: activeBackup.id,
                            restorationId: null,
                            loggedAt: new Date(),
                            entryType: "log",
                            level: "error",
                            message: `Agent too old for physical backups (needs ${MIN_PHYSICAL_AGENT_VERSION} or later)`,
                            command: null,
                            output: null,
                            exitCode: null,
                            durationMs: null,
                        });
                } else {
                    backupAction = true

                    await dbClient
                        .update(drizzleDb.schemas.backup)
                        .set(withUpdatedAt({status: "ongoing"}))
                        .where(eq(drizzleDb.schemas.backup.id, activeBackup.id));
                }
            }

            let logStreamData: ReturnType<typeof logStreamAction>;
            if (storedLogStreams) {
                try {
                    const stored = await syncLogStream(databaseUpdated, db.logStream, db.pitr, storedLogStreams.get(databaseUpdated.id));
                    logStreamData = logStreamAction(databaseUpdated, body.version, db.pitr, stored);
                    await syncSourceHealth(databaseUpdated.id, db.logStream?.health, stored);
                } catch (error) {
                    log.error({error, name: "handleDatabases", databaseId: databaseUpdated.id}, "Log stream sync failed");
                }
            }

            const restore = await prepareRestoration(databaseUpdated.id, agent, body.version, agentKey);
            if (restore) {
                restoreAction = true
                urlBackup = restore.file
                urlMeta = restore.metaFile
                backupSize = restore.size
                enginePayload = restore.enginePayload
            }
            const databaseWithProject = {
                ...databaseUpdated,
                project: existingDatabase.project,
            } as DatabaseWith;
            const resolvedCron = resolveBackupCron(databaseWithProject);
            const storages = await getDatabaseStorageChannels(databaseUpdated.id)
            const entry = formatDatabase(databaseWithProject, backupAction, restoreAction, urlBackup, storages, urlMeta, backupSize, methodConflict ? null : resolvedCron, logStreamData);
            if (enginePayload) Object.assign(entry.data.restore, enginePayload);
            applyStorageEncryption(entry, body.version, agentKey, agent.id);
            applyConfigEncryption(entry, body.version, keyring, agentKey, agent.id);
            await applyBackupKeys(entry, body.version, agent, agentKey, entry.generatedId);
            databasesResponse.push(entry);
        }
    }

    if (isAgentVersionAtLeast(body.version, MIN_AGENT_VERSION_DB_CONFIG)) {
        const seenIds = new Set(body.databases.map((d) => d.generatedId));

        const dashboardDbs = await dbClient.query.database.findMany({
            where: and(
                eq(drizzleDb.schemas.database.agentId, agent.id),
                isNotNull(drizzleDb.schemas.database.config),
                isNull(drizzleDb.schemas.database.deletedAt),
            ),
            with: {project: {with: {organization: {columns: {encryption: true}}}}},
        });

        for (const dashDb of dashboardDbs) {
            if (dashDb.agentDatabaseId && seenIds.has(dashDb.agentDatabaseId)) continue;

            const storages = await getDatabaseStorageChannels(dashDb.id);
            const resolvedCron = resolveBackupCron(dashDb as DatabaseWith);
            const entry = formatDatabase(dashDb, false, false, null, storages, null, null, resolvedCron);
            applyStorageEncryption(entry, body.version, agentKey, agent.id);
            applyConfigEncryption(entry, body.version, keyring, agentKey, agent.id);
            await applyBackupKeys(entry, body.version, agent, agentKey, entry.generatedId);
            databasesResponse.push(entry);
        }
    }

    return databasesResponse;
}
