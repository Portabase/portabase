"use server";

import {z} from "zod";
import {userAction} from "@/lib/safe-actions/actions";
import {ScheduleScopeSchema} from "@/features/schedules/actions/schedules.schema";
import {assertScheduleScope, scopeOrganizationIds} from "@/features/schedules/services/schedule-scope";
import {buildScheduleTimeline} from "@/features/schedules/services/timeline.service";

export const fetchScheduleTimelineAction = userAction
    .metadata({audit: false})
    .inputSchema(z.object({
        scope: ScheduleScopeSchema,
        windowHours: z.union([z.literal(24), z.literal(168)]),
        proximityMinutes: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30)]),
        includeFrequent: z.boolean().default(false),
    }))
    .action(async ({parsedInput, ctx}) => {
        await assertScheduleScope(ctx.user, parsedInput.scope);
        const organizationIds = await scopeOrganizationIds(parsedInput.scope);
        return buildScheduleTimeline(organizationIds, parsedInput.windowHours, parsedInput.proximityMinutes, parsedInput.includeFrequent);
    });
