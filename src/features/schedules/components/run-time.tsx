"use client";

import {TriangleAlert} from "lucide-react";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {humanReadableDate, timeAgo} from "@/utils/date-formatting";
import {MIN_AGENT_TIMEZONE_VERSION} from "@/features/agents/utils/version";
import type {UpcomingBackupRow} from "@/features/schedules/types";

const TIMEZONE_HINTS = {
    update_agent: `Agent timezone unknown, computed in UTC. Update the agent to ${MIN_AGENT_TIMEZONE_VERSION} or later.`,
    set_tz: "Agent timezone unknown, computed in UTC. Set TZ on the agent.",
};

export const RunTime = ({row}: {row: Pick<UpcomingBackupRow, "nextRunAt" | "agentTimezone" | "timezoneHint">}) => {
    if (!row.nextRunAt) return <span className="text-muted-foreground">—</span>;
    const zone = row.agentTimezone ?? "UTC";
    const agentTime = new Intl.DateTimeFormat("en-GB", {timeZone: zone, dateStyle: "short", timeStyle: "short"}).format(new Date(row.nextRunAt));
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <div className="flex cursor-help flex-col whitespace-nowrap">
                    <span className="flex items-center gap-1">
                        <span className="decoration-muted-foreground/50 underline decoration-dotted underline-offset-4">{humanReadableDate(row.nextRunAt)}</span>
                        {row.timezoneHint && <TriangleAlert className="size-3.5 text-amber-600"/>}
                    </span>
                    <span className="text-muted-foreground text-xs">{timeAgo(row.nextRunAt)}</span>
                </div>
            </TooltipTrigger>
            <TooltipContent className="flex flex-col gap-0.5">
                <span>Agent time: {agentTime} ({zone})</span>
                {row.timezoneHint && <span>{TIMEZONE_HINTS[row.timezoneHint]}</span>}
            </TooltipContent>
        </Tooltip>
    );
};
