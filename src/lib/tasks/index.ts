import cron from "node-cron";
import {retentionCleanTask} from "@/lib/tasks/database";
import {env} from "@/env.mjs";
import {backupCleanTask, restorationCleanTask} from "@/lib/tasks/cleaning";
import {
    checkAgentsHealthError,
    checkDatabasesHealthError,
    deleteHealthLogsOlderThan12h
} from "@/db/services/healthcheck";
import {checkBackupPresenceTask} from "@/db/services/backup-presence";
import {logger} from "@/lib/logger";
import {cleanJobLogsTask} from "@/lib/tasks/cleaning/job-logs-cleanup";
import {cleanDeletedBackupsTask} from "@/lib/tasks/cleaning/backups-cleanup";
import {runAuditSealJob} from "@/features/audit/tasks";
import {sweepInterruptedAttempts} from "@/features/audit/tasks/sweep";

const log = logger.child({module: "tasks"});

export const retentionJob = cron.schedule(env.RETENTION_CRON, async () => {
    try {
        log.info({ job: "cron", action: "start", name: "retentionJob" }, "Retention Job started");
        await retentionCleanTask();
    } catch (err) {
        log.error({ job: "cron", name: "retentionJob", error: err }, "Retention Job Error");
    }
});

export const cleaningJob = cron.schedule("* * * * *", async () => {
    try {
        log.debug({ job: "cron", action: "start", name: "cleaningJob" }, "Cleaning Job started");
        await backupCleanTask();
        await restorationCleanTask();
    } catch (err) {
        log.error({ job: "cron", name: "cleaningJob", error: err }, "Cleaning Job Error");
    }
});

export const cleaningHealthcheckLogsJob = cron.schedule(env.CLEANING_HEALTHCHECK_LOGS_CRON, async () => {
    try {
        log.info({ job: "cron", action: "start", name: "cleaningHealthcheckLogsJob" }, "Cleaning Health Logs Job started");
        await deleteHealthLogsOlderThan12h();
    } catch (err) {
        log.error({ job: "cron", name: "cleaningHealthcheckLogsJob", error: err }, "Cleaning Health Logs Job Error");
    }
});


export const healthcheckAgentAndDatabaseJob = cron.schedule(env.HEALTHCHECK_CRON, async () => {
    try {
        log.info({ job: "cron", action: "start", name: "healthcheckAgentAndDatabaseJob" }, "Healthcheck Jobs started");
        await checkAgentsHealthError();
        await checkDatabasesHealthError()
    } catch (err) {
        log.error({ job: "cron", name: "healthcheckAgentAndDatabaseJob", error: err }, "Healthcheck Jobs Error");
    }
});

export const checkBackupPresenceJob = cron.schedule(env.BACKUP_PRESENCE_CRON, async () => {
    try {
        log.info({ job: "cron", action: "start", name: "checkBackupPresenceJob" }, "Backup presence Job started");
        await checkBackupPresenceTask({
            batchSize: env.BACKUP_PRESENCE_BATCH_SIZE,
            staleHours: env.BACKUP_PRESENCE_STALE_HOURS,
            concurrency: env.BACKUP_PRESENCE_CONCURRENCY,
        });
    } catch (err) {
        log.error({ job: "cron", name: "checkBackupPresenceJob", error: err }, "Backup presence Job Error");
    }
});

export function startCleaningJobLogsCron() {
    cron.schedule(env.CLEANING_JOB_LOGS_CRON, async () => {
        try {
            log.info({ job: "cron", action: "start", name: "cleaningJobLogsJob" }, "Job logs cleanup started");
            await cleanJobLogsTask();
        } catch (err) {
            log.error({ job: "cron", name: "cleaningJobLogsJob", error: err }, "Job logs cleanup Error");
        }
    });
}

export function startCleaningBackupsCron() {
    cron.schedule(env.CLEANING_BACKUPS_CRON, async () => {
        try {
            log.info({ job: "cron", action: "start", name: "cleaningBackupsJob" }, "Deleted backups cleanup started");
            await cleanDeletedBackupsTask();
        } catch (err) {
            log.error({ job: "cron", name: "cleaningBackupsJob", error: err }, "Deleted backups cleanup Error");
        }
    });
}

export function startAuditCrons() {
    // Sealed days are UTC days, so the schedule is read in UTC whatever TZ is: "15 0 * * *" always runs
    // 15 minutes after the day it seals ends (in server time, TZ=Europe/Paris would run it before UTC midnight).
    cron.schedule(env.AUDIT_SEAL_CRON, async () => {
        try {
            log.info({ job: "cron", action: "start", name: "auditSealJob" }, "Audit seal job started");
            await runAuditSealJob();
        } catch (err) {
            log.error({ job: "cron", name: "auditSealJob", error: err }, "Audit seal job Error");
        }
    }, { timezone: "UTC" });
    cron.schedule("0 * * * *", async () => {
        try {
            await sweepInterruptedAttempts(new Date());
        } catch (err) {
            log.error({ job: "cron", name: "auditSweepJob", error: err }, "Audit sweep job Error");
        }
    });
}
