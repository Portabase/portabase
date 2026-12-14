import {and, eq, sql} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {db as dbClient} from "@/db";
import {withUpdatedAt} from "@/db/utils";
import type {LogStreamHealth} from "@/db/schema/19_log-archive";
import {logger} from "@/lib/logger";
import {sendNotificationsBackupRestore} from "@/features/notifications/utils/notifications.helpers";
import {formatBytes} from "@/features/stats/utils/format-bytes";
import {findAlertTarget, type StoredLogStream} from "./log-stream.helpers";

const log = logger.child({module: "api/agent/status/source-health"});
const {logStream} = drizzleDb.schemas;

const RAISE_BELOW = 0.2;
const CLEAR_ABOVE = 0.3;

type SlotHealth = NonNullable<LogStreamHealth["slot"]>;
export type SourceAlertTransition = "raise" | "clear";
export type SourceHealthNotifier = (databaseId: string, transition: SourceAlertTransition, health: LogStreamHealth) => Promise<void>;

const keepLimitOf = (slot: SlotHealth) => (slot.keepLimit !== null && slot.keepLimit > 0 ? slot.keepLimit : null);
const pastLimit = (slot: SlotHealth) => slot.walStatus === "unreserved";

export function headroomRatio(health: LogStreamHealth): number | null {
    if (!health.slot) return null;
    const keepLimit = keepLimitOf(health.slot);
    if (keepLimit === null) return 0;
    return Math.max(0, health.slot.safeWalSize ?? 0) / keepLimit;
}

export function sourceAlertTransition(health: LogStreamHealth, alertAt: Date | null): SourceAlertTransition | null {
    const ratio = headroomRatio(health);
    if (!health.slot || ratio === null || health.slot.walStatus === "lost") return null;
    if (alertAt === null) return ratio < RAISE_BELOW || pastLimit(health.slot) ? "raise" : null;
    return keepLimitOf(health.slot) !== null && !pastLimit(health.slot) && ratio > CLEAR_ABOVE ? "clear" : null;
}

export function sourceAlertMessage(name: string, transition: SourceAlertTransition, health: LogStreamHealth): string {
    const prefix = `Point-in-time recovery for ${name}:`;
    const slot = health.slot;
    const keepLimit = slot ? keepLimitOf(slot) : null;
    const safe = formatBytes(Math.max(0, slot?.safeWalSize ?? 0));
    if (transition === "clear") return `${prefix} WAL headroom on the source is back to ${safe} of ${formatBytes(keepLimit)}.`;
    if (keepLimit === null) return `${prefix} max_slot_wal_keep_size is not set, so the replication slot can fill the source disk.`;
    if (slot && pastLimit(slot)) return `${prefix} the replication slot is past max_slot_wal_keep_size and can be dropped at the next checkpoint.`;
    return `${prefix} ${safe} of WAL left on the source before its replication slot is dropped (limit ${formatBytes(keepLimit)}).`;
}

async function notifySourceHealth(databaseId: string, transition: SourceAlertTransition, health: LogStreamHealth) {
    const target = await findAlertTarget(databaseId);
    if (!target) return;
    await sendNotificationsBackupRestore(target, transition === "raise" ? "error_backup" : "success_backup_recovered", {
        title: transition === "raise" ? "PITR Source At Risk" : "PITR Source Recovered",
        message: sourceAlertMessage(target.name, transition, health),
    });
}

export async function syncSourceHealth(
    databaseId: string,
    health: LogStreamHealth | undefined,
    stored: StoredLogStream | undefined,
    notify: SourceHealthNotifier = notifySourceHealth,
): Promise<void> {
    if (!health || !stored || health.checkedAt === stored.health?.checkedAt) return;
    const transition = sourceAlertTransition(health, stored.sourceAlertAt);
    const [saved] = await dbClient
        .update(logStream)
        .set(withUpdatedAt({
            health,
            ...(transition === "raise" && {sourceAlertAt: new Date()}),
            ...(transition === "clear" && {sourceAlertAt: null}),
        }))
        .where(and(
            eq(logStream.databaseId, databaseId),
            sql`${logStream.sourceAlertAt} is not distinct from ${stored.sourceAlertAt}::timestamptz`,
        ))
        .returning({databaseId: logStream.databaseId});
    if (!saved || !transition) return;
    try {
        await notify(databaseId, transition, health);
    } catch (error) {
        log.error({error, name: "syncSourceHealth", databaseId}, "Failed to send the source health notification");
    }
}
