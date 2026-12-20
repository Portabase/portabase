import {agentSupportsPhysical} from "@/features/agents/utils/version";
import {DatabaseWith, RetentionPolicy} from "@/db/schema/07_database";
import {StoragePolicy} from "@/db/schema/13_storage-policy";
import {AlertPolicy} from "@/db/schema/10_alert-policy";


export function resolveStoragePolicies(db: DatabaseWith): StoragePolicy[] {
    const own = db.storagePolicies ?? [];
    if (own.length > 0) return own;
    return db.project?.storagePolicies ?? [];
}

export function resolveAlertPolicies(db: DatabaseWith): AlertPolicy[] {
    const own = db.alertPolicies ?? [];
    if (own.length > 0) return own;
    return db.project?.alertPolicies ?? [];
}

export function inheritedChannelNames(
    ownPolicies: { enabled: boolean }[],
    projectPolicies: { channelId: string; enabled: boolean }[],
    channels: { id: string; name: string }[],
): string[] {
    if (ownPolicies.length > 0) return [];
    const inheritedIds = new Set(projectPolicies.filter((policy) => policy.enabled).map((policy) => policy.channelId));
    return channels.filter((channel) => inheritedIds.has(channel.id)).map((channel) => channel.name);
}

export function resolveRetentionPolicy(db: DatabaseWith): RetentionPolicy | null {
    return db.retentionPolicy ?? db.project?.retentionPolicy ?? null;
}

export function resolveBackupCron(db: { backupPolicy: string | null; project?: { backupPolicy: string | null } | null }): string | null {
    return db.backupPolicy ?? db.project?.backupPolicy ?? null;
}

export type BackupScheduleState = "active" | "paused" | "method_conflict" | "agent_too_old" | "none";

export function effectiveBackupCron(
    database: {backupPolicy: string | null; backupPaused: boolean; methodConflict: string | null; backupEngine: string; project?: {backupPolicy: string | null} | null},
    agentVersion: string | null | undefined,
): {cron: string | null; state: BackupScheduleState; inherited: boolean} {
    const resolved = resolveBackupCron(database);
    const inherited = resolved !== null && database.backupPolicy === null;
    const blocked = (state: BackupScheduleState) => ({cron: null, state, inherited});
    if (database.backupPaused) return blocked("paused");
    if (resolved === null) return blocked("none");
    if (database.methodConflict) return blocked("method_conflict");
    if (database.backupEngine === "physical" && !agentSupportsPhysical(agentVersion)) return blocked("agent_too_old");
    return {cron: resolved, state: "active", inherited};
}

export const effectiveBackupCronOfRow = (row: {
    backupPolicy: string | null;
    backupPaused: boolean;
    methodConflict: string | null;
    backupEngine: string;
    projectBackupPolicy: string | null;
    agentVersion: string | null | undefined;
}) => effectiveBackupCron({...row, project: {backupPolicy: row.projectBackupPolicy}}, row.agentVersion);

const ENCRYPTION_LEVELS = ["system", "organization", "project", "database"] as const;
export type EncryptionLevel = (typeof ENCRYPTION_LEVELS)[number];

export function resolveEncryptionSource(
    flags: Partial<Record<EncryptionLevel, boolean | null | undefined>>,
): EncryptionLevel | null {
    return ENCRYPTION_LEVELS.find((level) => flags[level]) ?? null;
}
