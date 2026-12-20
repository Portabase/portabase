import type {BackupScheduleState} from "@/features/database/utils/policy-resolution";

export type UpcomingBackupRow = {
    id: string;
    databaseId: string;
    databaseName: string;
    dbms: string;
    backupEngine: string;
    projectId: string;
    projectName: string;
    organizationId: string;
    organizationName: string;
    agentId: string;
    agentName: string;
    agentOnline: boolean;
    agentTimezone: string | null;
    timezoneHint: "update_agent" | "set_tz" | null;
    cron: string | null;
    fullBackupCron: string | null;
    fullEveryDays: number | null;
    inherited: boolean;
    state: BackupScheduleState;
    nextRunAt: string | null;
    nextRunIsFull: boolean;
    lastBackup: {status: string; createdAt: string; durationMs: number | null} | null;
};

export type ScheduleViewer = {
    activeOrganizationId: string | null;
    canManageActiveOrganization: boolean;
    showOrganization: boolean;
};

export type TimelineRunTuple = [startMinute: number, durationSeconds: number, flags: number];

export const RUN_CONFLICT = 1;
export const RUN_FULL = 2;

export type TimelineSource = {
    key: string;
    foreign: boolean;
    databaseId: string | null;
    databaseName: string;
    projectId: string | null;
    projectName: string | null;
    organizationId: string | null;
    backupEngine: string | null;
    cron: string | null;
    fullBackupCron: string | null;
    fullEveryDays: number | null;
    inherited: boolean;
    frequent: boolean;
    estimatedMs: number | null;
    fullEstimatedMs: number | null;
    suggestion: {hour: number; minute: number; cron: string; nextStart: number} | null;
    noFreeSlot: boolean;
    runs: TimelineRunTuple[];
};

export type TimelineLane = {
    agentId: string;
    agentName: string;
    agentTimezone: string | null;
    sourceCount: number;
    foreignCount: number;
    hiddenFrequent: number;
    veryFrequent: number;
    unreadable: number;
    collisionCount: number;
    heat: number[];
    sources: TimelineSource[];
};

export type TimelineCollision = {
    key: string;
    agentId: string;
    sourceKeys: string[];
    occurrences: [start: number, end: number][];
};

export type ScheduleTimeline = {
    origin: number;
    bucketStart: number;
    bucketMs: number;
    bucketCount: number;
    lanes: TimelineLane[];
    collisions: TimelineCollision[];
    agentsWithConflicts: number;
};
