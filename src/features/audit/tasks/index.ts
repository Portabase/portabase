import "server-only";
import {purgeExpiredEvents} from "@/features/audit/tasks/purge";
import {recentSealedDays, sealPendingDays, verifySeals} from "@/features/audit/tasks/seal";
import {oldestCompleteDay} from "@/features/audit/tasks/lock";
import {uploadSealedDays} from "@/features/audit/tasks/archive";

export async function runAuditSealJob(now = new Date()): Promise<void> {
    await sealPendingDays(now);
    await uploadSealedDays(now);
    await verifySeals((await recentSealedDays(7)).filter((day) => day >= oldestCompleteDay(now)));
    await purgeExpiredEvents(now);
}
