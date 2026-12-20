import "server-only";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schemas } from "@/db";
import { DatabaseWith } from "@/db/schema/07_database";
import type {
  OnboardingDbSettings,
  EventKind,
} from "@/features/onboarding/types";
import {
  resolveStoragePolicies,
  resolveAlertPolicies,
  resolveRetentionPolicy,
  resolveBackupCron,
} from "@/features/database/utils/policy-resolution";

export type AvailableDatabase = Awaited<
  ReturnType<typeof getOrganizationAvailableDatabases>
>[number];

export async function getOrganizationAvailableDatabases(
  organizationId: string,
  projectId?: string,
) {
  const { database, agent, organizationAgent } = schemas;
  const linkedAgentIds = db
    .select({ id: organizationAgent.agentId })
    .from(organizationAgent)
    .where(eq(organizationAgent.organizationId, organizationId));

  return db
    .select({ id: database.id, name: database.name, agent: { name: agent.name } })
    .from(database)
    .innerJoin(agent, eq(agent.id, database.agentId))
    .where(
      and(
        isNull(database.deletedAt),
        sql`${agent.isArchived} IS NOT TRUE`,
        projectId
          ? or(isNull(database.projectId), eq(database.projectId, projectId))
          : isNull(database.projectId),
        or(eq(agent.organizationId, organizationId), inArray(agent.id, linkedAgentIds)),
      ),
    )
    .orderBy(desc(database.createdAt));
}

export async function getDatabasesSettings(
  databaseIds: string[],
): Promise<Record<string, OnboardingDbSettings>> {
  if (databaseIds.length === 0) return {};

  const dbs = (await db.query.database.findMany({
    where: (d, { inArray }) => inArray(d.id, databaseIds),
    with: {
      retentionPolicy: true,
      alertPolicies: true,
      storagePolicies: true,
      project: {
        with: {
          retentionPolicy: true,
          alertPolicies: true,
          storagePolicies: true,
        },
      },
    },
  })) as DatabaseWith[];

  const result: Record<string, OnboardingDbSettings> = {};

  for (const dbRow of dbs) {
    const settings: OnboardingDbSettings = {};

    const rp = resolveRetentionPolicy(dbRow);
    if (rp) {
      settings.retention = {
        type: rp.type,
        count: rp.count ?? 7,
        days: rp.days ?? 30,
        gfs: {
          hourly: rp.gfsHourly ?? 0,
          daily: rp.gfsDaily ?? 7,
          weekly: rp.gfsWeekly ?? 4,
          monthly: rp.gfsMonthly ?? 12,
          yearly: rp.gfsYearly ?? 3,
        },
      };
    }

    const cron = resolveBackupCron(dbRow);
    settings.backupMethod = cron ? "automatic" : "manual";
    if (cron) settings.backupCron = cron;

    const alerts = resolveAlertPolicies(dbRow);
    if (alerts.length > 0) {
      settings.notificationPolicies = alerts.map((a) => ({
        channelId: a.notificationChannelId,
        eventKinds: a.eventKinds as EventKind[],
        enabled: a.enabled,
      }));
    }

    const storages = resolveStoragePolicies(dbRow);
    if (storages.length > 0) {
      settings.storagePolicies = storages.map((s) => ({
        channelId: s.storageChannelId,
        enabled: s.enabled,
      }));
    }

    result[dbRow.id] = settings;
  }

  return result;
}
