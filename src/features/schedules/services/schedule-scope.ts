import "server-only";
import {and, eq} from "drizzle-orm";
import {db} from "@/db";
import {member} from "@/db/schema/04_member";
import {ForbiddenError} from "@/lib/safe-actions/actions";
import {isInstanceAdmin} from "@/features/audit/scope";
import {getDashboardScope} from "@/features/stats/queries/scope.queries";
import type {ScheduleScope} from "@/features/schedules/actions/schedules.schema";

export async function assertScheduleScope(user: Parameters<typeof isInstanceAdmin>[0], scope: ScheduleScope): Promise<void> {
    if (scope.kind === "dashboard" || isInstanceAdmin(user)) return;
    if (scope.kind === "instance") throw new ForbiddenError();
    const membership = await db.query.member.findFirst({
        columns: {role: true},
        where: and(eq(member.userId, user.id), eq(member.organizationId, scope.organizationId)),
    });
    if (!membership || !["owner", "admin", "member"].includes(membership.role)) throw new ForbiddenError();
}

export async function scopeOrganizationIds(scope: ScheduleScope): Promise<string[] | null> {
    if (scope.kind === "organization") return [scope.organizationId];
    if (scope.kind === "dashboard") return getDashboardScope();
    return null;
}
