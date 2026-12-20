import "server-only";
import {getActiveMember} from "@/lib/auth/auth";
import type {ScheduleViewer} from "@/features/schedules/types";

export async function getScheduleViewer(showOrganization: boolean): Promise<ScheduleViewer> {
    const activeMember = await getActiveMember();
    return {
        activeOrganizationId: activeMember?.organizationId ?? null,
        canManageActiveOrganization: activeMember?.role === "owner" || activeMember?.role === "admin",
        showOrganization,
    };
}
