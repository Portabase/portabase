import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import * as drizzleDb from "@/db";
import { withUpdatedAt } from "@/db/utils";
import { type DatabaseConfigFormType, databaseTypeOptions, postgresTlsOn, pruneAgentConfig } from "@/features/database/schemas/database-config.schema";
import { getCredentialKeyring } from "@/features/agents/utils/keys.server";
import type { CredentialKeyring } from "@/features/database/utils/credential-cipher";
import { encryptConfigSecrets } from "@/features/database/utils/credential-crypto";
import { unsupportedSnapshotPattern } from "@/features/database/utils/backup-engine";
import { engineFromWire, hasBackupMethod, splitMethod } from "@/features/database/utils/backup-method";
import {
  agentSupportsDatabaseConfig,
  agentSupportsDbms,
  agentSupportsPhysical,
  agentSupportsPostgresTls,
  MIN_DATABASE_CONFIG_AGENT_VERSION,
  MIN_DBMS_AGENT_VERSION,
  MIN_PHYSICAL_AGENT_VERSION,
  MIN_POSTGRES_TLS_AGENT_VERSION,
} from "@/features/agents/utils/version";

export class DatabaseConfigError extends Error {
  constructor(message: string, readonly status: 404 | 422 | 500 = 422) {
    super(message);
  }
}

const pitrOn = (config: unknown) => (config as { options?: { pitr?: unknown } } | null)?.options?.pitr === true;
const TLS_TOO_OLD = `Postgres TLS requires agent ${MIN_POSTGRES_TLS_AGENT_VERSION} or later`;

export async function upsertDatabaseConfig({
  agentId,
  databaseId,
  agentDatabaseId,
  data,
}: {
  agentId: string;
  databaseId?: string;
  agentDatabaseId?: string;
  data: DatabaseConfigFormType;
}) {
  let keyring: CredentialKeyring;
  try {
    keyring = await getCredentialKeyring();
  } catch {
    throw new DatabaseConfigError("Encryption key unavailable; cannot store credentials", 500);
  }

  const { config: nextConfig, method } = splitMethod(pruneAgentConfig(data.config as Record<string, unknown>));
  const hasMethod = hasBackupMethod(data.dbms);

  if (databaseId) {
    const existing = await db.query.database.findFirst({
      where: and(
        eq(drizzleDb.schemas.database.id, databaseId),
        eq(drizzleDb.schemas.database.agentId, agentId),
      ),
    });
    if (!existing) throw new DatabaseConfigError("Database not found", 404);

    const engine = existing.backupEngine;
    const changesMethod =
      (!hasMethod && engine !== "archive") ||
      (hasMethod && method !== undefined && engineFromWire(method) !== engine);
    if (changesMethod) throw new DatabaseConfigError("The backup method cannot be changed after creation.");
    const badPattern = engine === "restic" ? unsupportedSnapshotPattern(nextConfig) : undefined;
    if (badPattern) {
      throw new DatabaseConfigError(`Exclude pattern "${badPattern}": brace patterns {a,b} are not supported in Snapshots mode.`);
    }
    if (engine === "physical" && existing.config != null && pitrOn(nextConfig) && !pitrOn(existing.config)) {
      const [stopping] = await db
        .select({ databaseId: drizzleDb.schemas.logStream.databaseId })
        .from(drizzleDb.schemas.logStream)
        .where(eq(drizzleDb.schemas.logStream.databaseId, databaseId));
      if (stopping) {
        throw new DatabaseConfigError("Point-in-time recovery is still stopping on the agent. Wait until the stream is stopped, then turn it on again.");
      }
    }

    if (postgresTlsOn(nextConfig) && !postgresTlsOn(existing.config)) {
      const agent = await db.query.agent.findFirst({
        where: eq(drizzleDb.schemas.agent.id, agentId),
        columns: { version: true },
      });
      if (!agentSupportsPostgresTls(agent?.version)) throw new DatabaseConfigError(TLS_TOO_OLD);
    }

    const config = encryptConfigSecrets(
      data.dbms,
      nextConfig,
      existing.config as Record<string, unknown> | null,
      keyring,
    );

    const [updated] = await db
      .update(drizzleDb.schemas.database)
      .set(withUpdatedAt({ name: data.name, dbms: data.dbms, config }))
      .where(and(
        eq(drizzleDb.schemas.database.id, databaseId),
        eq(drizzleDb.schemas.database.agentId, agentId),
      ))
      .returning();
    if (!updated) throw new DatabaseConfigError("Database not found", 404);
    return updated;
  }

  const engine = hasMethod ? (engineFromWire(method) ?? "archive") : "archive";
  const agent = await db.query.agent.findFirst({
    where: eq(drizzleDb.schemas.agent.id, agentId),
    columns: { version: true },
  });
  if (!agent) throw new DatabaseConfigError("Agent not found", 404);
  if (!agentSupportsDatabaseConfig(agent.version)) {
    throw new DatabaseConfigError(`Declaring databases from the dashboard requires agent ${MIN_DATABASE_CONFIG_AGENT_VERSION} or later`);
  }
  if (!agentSupportsDbms(agent.version, data.dbms)) {
    const label = databaseTypeOptions.find((option) => option.value === data.dbms)?.label ?? data.dbms;
    throw new DatabaseConfigError(`${label} sources require agent ${MIN_DBMS_AGENT_VERSION[data.dbms]} or later`);
  }
  if (postgresTlsOn(nextConfig) && !agentSupportsPostgresTls(agent.version)) {
    throw new DatabaseConfigError(TLS_TOO_OLD);
  }
  if (engine === "physical" && !agentSupportsPhysical(agent.version)) {
    throw new DatabaseConfigError(`Physical backups require agent ${MIN_PHYSICAL_AGENT_VERSION} or later`);
  }
  const badPattern = engine === "restic" ? unsupportedSnapshotPattern(nextConfig) : undefined;
  if (badPattern) {
    throw new DatabaseConfigError(`Exclude pattern "${badPattern}": brace patterns {a,b} are not supported in Snapshots mode.`);
  }

  if (agentDatabaseId) {
    const [known] = await db
      .select({ id: drizzleDb.schemas.database.id })
      .from(drizzleDb.schemas.database)
      .where(and(eq(drizzleDb.schemas.database.agentDatabaseId, agentDatabaseId), isNull(drizzleDb.schemas.database.deletedAt)));
    if (known) throw new DatabaseConfigError("This identifier is already used by another source. Edit that source, or remove generated_id to create a new one.");
  }

  const config = encryptConfigSecrets(data.dbms, nextConfig, undefined, keyring);

  const [created] = await db
    .insert(drizzleDb.schemas.database)
    .values({
      agentId,
      name: data.name,
      dbms: data.dbms,
      config,
      backupEngine: engine,
      ...(agentDatabaseId ? { agentDatabaseId } : {}),
    })
    .returning();
  return created;
}
