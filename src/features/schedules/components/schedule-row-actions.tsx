"use client";

import {BackupButton} from "@/features/database/components/backup-button";
import {CronButton} from "@/features/database/components/cron-button";
import {BackupPauseButton} from "@/features/database/components/backup-pause-button";
import {isRunning} from "@/features/database/utils/poll-interval";
import type {BackupEngine} from "@/features/database/utils/backup-method";
import type {UpcomingBackupRow} from "@/features/schedules/types";

export const ScheduleRowActions = ({row}: {row: UpcomingBackupRow}) => (
    <div className="flex items-center justify-end gap-2">
        <BackupButton
            databaseId={row.databaseId}
            engine={row.backupEngine as BackupEngine}
            disable={!row.agentOnline || row.state === "method_conflict" || (row.lastBackup !== null && isRunning(row.lastBackup.status))}
            iconOnly
        />
        <CronButton
            scope={{type: "database", id: row.databaseId}}
            currentCron={row.inherited ? null : row.cron}
            queryKey={["schedules"]}
            fullBackup={row.backupEngine === "physical"
                ? {databaseId: row.databaseId, currentCron: row.fullBackupCron, fullEveryDays: row.fullEveryDays}
                : undefined}
        />
        <BackupPauseButton databaseId={row.databaseId} paused={row.state === "paused"} iconOnly/>
    </div>
);
