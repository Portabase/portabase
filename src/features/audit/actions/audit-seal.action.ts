"use server";

import {asc, gte} from "drizzle-orm";
import {db} from "@/db";
import {auditSeal} from "@/db/schema/18_audit-event";
import {systemAdminAction} from "@/lib/safe-actions/actions";
import {recordAudit} from "@/features/audit/record";
import {userActor} from "@/features/audit/action-audit";
import {oldestCompleteDay} from "@/features/audit/tasks/lock";
import {verifySeals} from "@/features/audit/tasks/seal";

export const verifyAllSealsAction = systemAdminAction
    .metadata({audit: false})
    .action(async ({ctx}) => {
        const days = (await db.select({day: auditSeal.day}).from(auditSeal).where(gte(auditSeal.day, oldestCompleteDay())).orderBy(asc(auditSeal.day)))
            .map((row) => row.day);
        const results = await verifySeals(days);
        const failed = results.filter((result) => !result.ok).map((result) => result.day);
        await recordAudit({
            code: 9807,
            outcome: "success",
            actor: userActor(ctx.user),
            context: {source: "ui"},
            data: {count: results.length, failed, allOk: failed.length === 0},
        });
        return {checked: results.length, failed};
    });
