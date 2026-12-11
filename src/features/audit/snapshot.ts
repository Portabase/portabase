import "server-only";
import {createHash} from "node:crypto";
import {eq, getTableColumns, getTableName, inArray, sql, type Table} from "drizzle-orm";
import {alias} from "drizzle-orm/pg-core";
import {db} from "@/db";
import {setting} from "@/db/schema/01_setting";
import {account, user} from "@/db/schema/02_user";
import {organization} from "@/db/schema/03_organization";
import {member} from "@/db/schema/04_member";
import {invitation} from "@/db/schema/05_invitation";
import {project} from "@/db/schema/06_project";
import {backup, database, restoration, retentionPolicy} from "@/db/schema/07_database";
import {agent, organizationAgent} from "@/db/schema/08_agent";
import {notificationChannel, organizationNotificationChannel} from "@/db/schema/09_notification-channel";
import {alertPolicy} from "@/db/schema/10_alert-policy";
import {organizationStorageChannel, storageChannel} from "@/db/schema/12_storage-channel";
import {storagePolicy} from "@/db/schema/13_storage-policy";
import {backupStorage} from "@/db/schema/14_storage-backup";
import {apikey} from "@/db/schema/16_apikey";
import type {AuditTargetType} from "@/features/audit/types";

export type ResolvedTarget = {
    id: string;
    label: string | null;
    organizationId: string | null;
    snapshot: Record<string, unknown>;
    sensitive: Record<string, string>;
};

type Resolver = (ids: string[]) => Promise<ResolvedTarget[]>;
type Row = Record<string, unknown>;

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex");

function toResolvedTarget(id: string, label: unknown, organizationId: unknown, row: Row, sensitiveColumns: string[] = []): ResolvedTarget {
    const snapshot: Row = {};
    const sensitive: Record<string, string> = {};
    for (const [column, value] of Object.entries(row)) {
        if (sensitiveColumns.includes(column)) sensitive[column] = digest(value);
        else snapshot[column] = value;
    }
    return {
        id,
        label: label === null || label === undefined ? null : String(label),
        organizationId: typeof organizationId === "string" ? organizationId : null,
        snapshot,
        sensitive,
    };
}

const SECRET_CONFIG = ["config"];

const minuteLabel = (date: Date | null | undefined) => (date ? `${date.toISOString().slice(0, 16).replace("T", " ")} UTC` : "unknown date");

// Raw SQL names: drizzle leaves columns unqualified in select fields, so "id" would bind to the inner table.
const linkedOrganizations = (link: Table, ownerColumn: string, owner: Table) =>
    sql<string[]>`coalesce((select array_agg(linked_organization.name order by linked_organization.name) from ${sql.identifier(getTableName(link))} link join organization linked_organization on linked_organization.id = link.organization_id where link.${sql.identifier(ownerColumn)} = ${sql.identifier(getTableName(owner))}.id), '{}')`;

const defaultStorage = alias(storageChannel, "audit_default_storage");
const auditStorage = alias(storageChannel, "audit_archive_storage");
const defaultNotification = alias(notificationChannel, "audit_default_notification");
const alertNotification = alias(notificationChannel, "audit_alert_notification");

const resolvers: Record<AuditTargetType, Resolver> = {
    user: async (ids) => (await db.select(getTableColumns(user)).from(user).where(inArray(user.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.email, null, row)),
    organization: async (ids) => (await db.select(getTableColumns(organization)).from(organization).where(inArray(organization.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.name, row.id, row)),
    member: async (ids) => (await db.select({...getTableColumns(member), email: user.email})
        .from(member).leftJoin(user, eq(user.id, member.userId)).where(inArray(member.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.email, row.organizationId, row)),
    invitation: async (ids) => (await db.select(getTableColumns(invitation)).from(invitation).where(inArray(invitation.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.email, row.organizationId, row)),
    project: async (ids) => (await db.select(getTableColumns(project)).from(project).where(inArray(project.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.name, row.organizationId, row)),
    database: async (ids) => (await db.select({...getTableColumns(database), project: project.name, organizationId: project.organizationId, organization: organization.name})
        .from(database).leftJoin(project, eq(project.id, database.projectId)).leftJoin(organization, eq(organization.id, project.organizationId)).where(inArray(database.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.name, row.organizationId, row, SECRET_CONFIG)),
    agent: async (ids) => (await db.select({...getTableColumns(agent), organizations: linkedOrganizations(organizationAgent, "agent_id", agent)}).from(agent).where(inArray(agent.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.name, row.organizationId, row)),
    notification_channel: async (ids) => (await db.select({...getTableColumns(notificationChannel), organizations: linkedOrganizations(organizationNotificationChannel, "notification_channel_id", notificationChannel)}).from(notificationChannel).where(inArray(notificationChannel.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.name, row.organizationId, row, SECRET_CONFIG)),
    storage_channel: async (ids) => (await db.select({...getTableColumns(storageChannel), organizations: linkedOrganizations(organizationStorageChannel, "storage_channel_id", storageChannel)}).from(storageChannel).where(inArray(storageChannel.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.name, row.organizationId, row, SECRET_CONFIG)),
    alert_policy: async (ids) => (await db.select({...getTableColumns(alertPolicy), channel: notificationChannel.name})
        .from(alertPolicy).leftJoin(notificationChannel, eq(notificationChannel.id, alertPolicy.notificationChannelId)).where(inArray(alertPolicy.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.channel, null, row)),
    storage_policy: async (ids) => (await db.select({...getTableColumns(storagePolicy), channel: storageChannel.name})
        .from(storagePolicy).leftJoin(storageChannel, eq(storageChannel.id, storagePolicy.storageChannelId)).where(inArray(storagePolicy.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.channel, null, row)),
    retention_policy: async (ids) => (await db.select(getTableColumns(retentionPolicy)).from(retentionPolicy).where(inArray(retentionPolicy.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.type, null, row)),
    backup: async (ids) => (await db.select({...getTableColumns(backup), database: database.name, organizationId: project.organizationId})
        .from(backup).leftJoin(database, eq(database.id, backup.databaseId)).leftJoin(project, eq(project.id, database.projectId)).where(inArray(backup.id, ids)))
        .map((row) => toResolvedTarget(row.id, `${row.database ?? row.databaseId} (backup ${minuteLabel(row.createdAt)})`, row.organizationId, row)),
    backup_storage: async (ids) => (await db.select({...getTableColumns(backupStorage), backupCreatedAt: backup.createdAt, databaseId: backup.databaseId, database: database.name, organizationId: project.organizationId})
        .from(backupStorage).leftJoin(backup, eq(backup.id, backupStorage.backupId)).leftJoin(database, eq(database.id, backup.databaseId)).leftJoin(project, eq(project.id, database.projectId)).where(inArray(backupStorage.id, ids)))
        .map((row) => toResolvedTarget(row.id, `${row.database ?? row.databaseId} (backup ${minuteLabel(row.backupCreatedAt)})`, row.organizationId, row)),
    restoration: async (ids) => (await db.select({...getTableColumns(restoration), database: database.name, organizationId: project.organizationId})
        .from(restoration).leftJoin(database, eq(database.id, restoration.databaseId)).leftJoin(project, eq(project.id, database.projectId)).where(inArray(restoration.id, ids)))
        .map((row) => toResolvedTarget(row.id, `${row.database ?? row.databaseId} (${minuteLabel(row.createdAt)})`, row.organizationId, row)),
    api_key: async (ids) => (await db.select(getTableColumns(apikey)).from(apikey).where(inArray(apikey.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.name ?? row.start, null, row, ["key"])),
    settings: async () => (await db.select({
        ...getTableColumns(setting),
        defaultStorageChannel: defaultStorage.name,
        defaultNotificationChannel: defaultNotification.name,
        auditStorageChannel: auditStorage.name,
        auditAlertChannel: alertNotification.name,
    }).from(setting)
        .leftJoin(defaultStorage, eq(defaultStorage.id, setting.defaultStorageChannelId))
        .leftJoin(defaultNotification, eq(defaultNotification.id, setting.defaultNotificationChannelId))
        .leftJoin(auditStorage, eq(auditStorage.id, setting.auditStorageChannelId))
        .leftJoin(alertNotification, eq(alertNotification.id, setting.auditAlertChannelId))
        .where(eq(setting.name, "system")))
        .map((row) => toResolvedTarget("system", "system", null, row, ["smtpPassword"])),
    account: async (ids) => (await db.select({id: account.id, providerId: account.providerId, accountId: account.accountId, userId: account.userId, createdAt: account.createdAt})
        .from(account).where(inArray(account.id, ids)))
        .map((row) => toResolvedTarget(row.id, row.providerId, null, row)),
    audit: async (ids) => ids.map((id) => toResolvedTarget(id, id, null, {})),
};

export async function resolveTargets(type: AuditTargetType, ids: string[]): Promise<ResolvedTarget[]> {
    if (ids.length === 0) return [];
    return resolvers[type](ids);
}
