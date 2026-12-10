import "server-only";
import {eq, inArray} from "drizzle-orm";
import {db} from "@/db";
import {setting} from "@/db/schema/01_setting";
import {user} from "@/db/schema/02_user";
import {organization} from "@/db/schema/03_organization";
import {member} from "@/db/schema/04_member";
import {invitation} from "@/db/schema/05_invitation";
import {project} from "@/db/schema/06_project";
import {backup, database, restoration, retentionPolicy} from "@/db/schema/07_database";
import {agent} from "@/db/schema/08_agent";
import {notificationChannel} from "@/db/schema/09_notification-channel";
import {alertPolicy} from "@/db/schema/10_alert-policy";
import {storageChannel} from "@/db/schema/12_storage-channel";
import {storagePolicy} from "@/db/schema/13_storage-policy";
import {backupStorage} from "@/db/schema/14_storage-backup";
import {apikey} from "@/db/schema/16_apikey";
import type {AuditTargetType} from "@/features/audit/types";

export type ResolvedTarget = {
    id: string;
    label: string | null;
    organizationId: string | null;
    snapshot: Record<string, unknown>;
};

type Resolver = (ids: string[]) => Promise<ResolvedTarget[]>;

const resolved = (id: string, label: string | null, organizationId: string | null, snapshot: Record<string, unknown>): ResolvedTarget => ({
    id,
    label,
    organizationId,
    snapshot,
});

const resolvers: Record<AuditTargetType, Resolver> = {
    user: async (ids) => (await db.select({id: user.id, email: user.email, name: user.name, role: user.role, banned: user.banned})
        .from(user).where(inArray(user.id, ids)))
        .map((row) => resolved(row.id, row.email, null, row)),
    organization: async (ids) => (await db.select({id: organization.id, name: organization.name, slug: organization.slug})
        .from(organization).where(inArray(organization.id, ids)))
        .map((row) => resolved(row.id, row.name, row.id, row)),
    member: async (ids) => (await db.select({id: member.id, role: member.role, organizationId: member.organizationId, userId: member.userId, email: user.email})
        .from(member).leftJoin(user, eq(user.id, member.userId)).where(inArray(member.id, ids)))
        .map((row) => resolved(row.id, row.email, row.organizationId, row)),
    invitation: async (ids) => (await db.select({id: invitation.id, email: invitation.email, role: invitation.role, status: invitation.status, organizationId: invitation.organizationId})
        .from(invitation).where(inArray(invitation.id, ids)))
        .map((row) => resolved(row.id, row.email, row.organizationId, row)),
    project: async (ids) => (await db.select({id: project.id, name: project.name, slug: project.slug, organizationId: project.organizationId})
        .from(project).where(inArray(project.id, ids)))
        .map((row) => resolved(row.id, row.name, row.organizationId, row)),
    database: async (ids) => (await db.select({id: database.id, name: database.name, dbms: database.dbms, projectId: database.projectId, agentId: database.agentId, organizationId: project.organizationId})
        .from(database).leftJoin(project, eq(project.id, database.projectId)).where(inArray(database.id, ids)))
        .map((row) => resolved(row.id, row.name, row.organizationId, row)),
    agent: async (ids) => (await db.select({id: agent.id, name: agent.name, version: agent.version, organizationId: agent.organizationId})
        .from(agent).where(inArray(agent.id, ids)))
        .map((row) => resolved(row.id, row.name, row.organizationId, row)),
    notification_channel: async (ids) => (await db.select({id: notificationChannel.id, name: notificationChannel.name, provider: notificationChannel.provider, enabled: notificationChannel.enabled, organizationId: notificationChannel.organizationId})
        .from(notificationChannel).where(inArray(notificationChannel.id, ids)))
        .map((row) => resolved(row.id, row.name, row.organizationId, row)),
    storage_channel: async (ids) => (await db.select({id: storageChannel.id, name: storageChannel.name, provider: storageChannel.provider, enabled: storageChannel.enabled, organizationId: storageChannel.organizationId})
        .from(storageChannel).where(inArray(storageChannel.id, ids)))
        .map((row) => resolved(row.id, row.name, row.organizationId, row)),
    alert_policy: async (ids) => (await db.select({id: alertPolicy.id, eventKinds: alertPolicy.eventKinds, enabled: alertPolicy.enabled, databaseId: alertPolicy.databaseId, projectId: alertPolicy.projectId, channel: notificationChannel.name})
        .from(alertPolicy).leftJoin(notificationChannel, eq(notificationChannel.id, alertPolicy.notificationChannelId)).where(inArray(alertPolicy.id, ids)))
        .map((row) => resolved(row.id, row.channel, null, row)),
    storage_policy: async (ids) => (await db.select({id: storagePolicy.id, enabled: storagePolicy.enabled, databaseId: storagePolicy.databaseId, projectId: storagePolicy.projectId, channel: storageChannel.name})
        .from(storagePolicy).leftJoin(storageChannel, eq(storageChannel.id, storagePolicy.storageChannelId)).where(inArray(storagePolicy.id, ids)))
        .map((row) => resolved(row.id, row.channel, null, row)),
    retention_policy: async (ids) => (await db.select({id: retentionPolicy.id, type: retentionPolicy.type, count: retentionPolicy.count, days: retentionPolicy.days, databaseId: retentionPolicy.databaseId, projectId: retentionPolicy.projectId})
        .from(retentionPolicy).where(inArray(retentionPolicy.id, ids)))
        .map((row) => resolved(row.id, row.type, null, row)),
    backup: async (ids) => (await db.select({id: backup.id, status: backup.status, fileSize: backup.fileSize, createdAt: backup.createdAt, databaseId: backup.databaseId, database: database.name, organizationId: project.organizationId})
        .from(backup).leftJoin(database, eq(database.id, backup.databaseId)).leftJoin(project, eq(project.id, database.projectId)).where(inArray(backup.id, ids)))
        .map((row) => resolved(row.id, `${row.database ?? row.databaseId} ${row.createdAt.toISOString()}`, row.organizationId, row)),
    restoration: async (ids) => (await db.select({id: restoration.id, status: restoration.status, backupId: restoration.backupId, databaseId: restoration.databaseId, createdAt: restoration.createdAt, database: database.name, organizationId: project.organizationId})
        .from(restoration).leftJoin(database, eq(database.id, restoration.databaseId)).leftJoin(project, eq(project.id, database.projectId)).where(inArray(restoration.id, ids)))
        .map((row) => resolved(row.id, `${row.database ?? row.databaseId} ${row.createdAt.toISOString()}`, row.organizationId, row)),
    backup_storage: async (ids) => (await db.select({id: backupStorage.id, backupId: backupStorage.backupId, storageChannelId: backupStorage.storageChannelId, status: backupStorage.status, size: backupStorage.size, createdAt: backup.createdAt, databaseId: backup.databaseId, database: database.name, organizationId: project.organizationId})
        .from(backupStorage).leftJoin(backup, eq(backup.id, backupStorage.backupId)).leftJoin(database, eq(database.id, backup.databaseId)).leftJoin(project, eq(project.id, database.projectId)).where(inArray(backupStorage.id, ids)))
        .map((row) => resolved(row.id, `${row.database ?? row.databaseId} ${row.createdAt?.toISOString() ?? ""}`.trim(), row.organizationId, row)),
    api_key: async (ids) => (await db.select({id: apikey.id, name: apikey.name, start: apikey.start, userId: apikey.referenceId, enabled: apikey.enabled})
        .from(apikey).where(inArray(apikey.id, ids)))
        .map((row) => resolved(row.id, row.name ?? row.start, null, row)),
    settings: async () => (await db.select({
        smtpHost: setting.smtpHost,
        smtpPort: setting.smtpPort,
        smtpUser: setting.smtpUser,
        smtpFrom: setting.smtpFrom,
        smtpSecure: setting.smtpSecure,
        defaultNotificationChannelId: setting.defaultNotificationChannelId,
        defaultStorageChannelId: setting.defaultStorageChannelId,
        encryption: setting.encryption,
        auditStorageChannelId: setting.auditStorageChannelId,
        auditAlertChannelId: setting.auditAlertChannelId,
        auditAlertCodes: setting.auditAlertCodes,
    }).from(setting).where(eq(setting.name, "system")))
        .map((row) => resolved("system", "system", null, row)),
    audit: async (ids) => ids.map((id) => resolved(id, id, null, {})),
};

export async function resolveTargets(type: AuditTargetType, ids: string[]): Promise<ResolvedTarget[]> {
    if (ids.length === 0) return [];
    return resolvers[type](ids);
}
