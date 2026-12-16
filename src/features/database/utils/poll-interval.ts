const BUSY_POLL_MS = 4_000;
const IDLE_POLL_MS = 30_000;

export const pollInterval = (busy: boolean) => (busy ? BUSY_POLL_MS : IDLE_POLL_MS);

export const isRunning = (status: string) => status === "waiting" || status === "ongoing";

type BackupRow = { status: string; incrementals?: BackupRow[] };

export const hasRunningBackup = (backups: BackupRow[]): boolean =>
    backups.some((backup) => isRunning(backup.status) || hasRunningBackup(backup.incrementals ?? []));
