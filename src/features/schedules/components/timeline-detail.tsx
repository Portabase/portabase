"use client";

import {useMemo} from "react";
import Link from "next/link";
import {X} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {cn} from "@/lib/utils";
import {formatDuration} from "@/utils/text";
import {layoutLane} from "@/features/schedules/utils/timeline-layout";
import {databaseHref, ScheduleText} from "@/features/schedules/components/upcoming-table";
import {dateTimeLabel, percent, rangeTicks, runsBetween, timeLabel, type DecodedRun} from "@/features/schedules/components/timeline-format";
import type {HeatmapRange} from "@/features/schedules/components/timeline-heatmap";
import type {ScheduleViewer, TimelineLane} from "@/features/schedules/types";

const ROW_HEIGHT = 28;

const RunBlock = ({run, row, range, viewer}: {run: DecodedRun; row: number; range: HeatmapRange; viewer: ScheduleViewer}) => {
    const {source} = run;
    const start = Math.max(run.start, range.start);
    const end = Math.min(run.end, range.end);
    const knownEstimate = run.full ? source.fullEstimatedMs ?? source.estimatedMs : source.estimatedMs ?? source.fullEstimatedMs;
    const className = cn(
        "absolute flex items-center overflow-hidden rounded-sm border px-1.5 text-[11px] leading-none whitespace-nowrap",
        run.conflict ? "border-amber-600/70 bg-amber-400/30 text-amber-900" : "border-sky-600/60 bg-sky-500/20 text-sky-900",
        source.foreign && "border-dashed opacity-70",
        !source.foreign && knownEstimate === null && "border-dashed",
    );
    const style = {
        left: `${percent(start, range.start, range.end)}%`,
        width: `${percent(end, range.start, range.end) - percent(start, range.start, range.end)}%`,
        minWidth: 6,
        top: row * ROW_HEIGHT + 4,
        height: ROW_HEIGHT - 6,
    };
    const label = <span className="truncate">{source.databaseName}{run.full && " · full"}</span>;
    const href = !source.foreign && source.organizationId === viewer.activeOrganizationId && source.databaseId && source.projectId
        ? databaseHref({databaseId: source.databaseId, projectId: source.projectId})
        : null;
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                {href
                    ? <Link href={href} className={cn(className, "hover:brightness-95")} style={style}>{label}</Link>
                    : <div className={className} style={style}>{label}</div>}
            </TooltipTrigger>
            <TooltipContent className="flex flex-col gap-0.5">
                <span className="font-medium">{source.databaseName}</span>
                {source.foreign
                    ? <span className="opacity-80">Runs on this agent; you can't see or change it</span>
                    : <span className="opacity-80">{source.projectName}</span>}
                <span>{dateTimeLabel.format(new Date(run.start))} → {timeLabel.format(new Date(run.end))}</span>
                {!source.foreign && (
                    <span className="opacity-80">
                        {run.full && "Full backup. "}
                        {knownEstimate === null ? "No history: 1 min assumed" : `Estimated ${formatDuration(run.end - run.start)} (median of the last runs)`}
                    </span>
                )}
                {source.cron && <span className="opacity-80">Schedule: <ScheduleText cron={source.cron}/></span>}
                {run.conflict && <span className="text-amber-300">Overlaps or starts close to another backup on this agent</span>}
            </TooltipContent>
        </Tooltip>
    );
};

const tickStep = (rangeMs: number) => (rangeMs <= 2 * 3_600_000 ? 15 : rangeMs <= 4 * 3_600_000 ? 30 : 60) * 60_000;

export const TimelineDetail = ({lanes, origin, range, truncated, proximityMs, viewer, onClose}: {
    lanes: TimelineLane[];
    origin: number;
    range: HeatmapRange;
    truncated: boolean;
    proximityMs: number;
    viewer: ScheduleViewer;
    onClose: () => void;
}) => {
    const visibleLanes = useMemo(() => lanes.flatMap((lane) => {
        const inRange = runsBetween(lane, origin, range.start, range.end);
        if (inRange.length === 0) return [];
        const layout = layoutLane(inRange, proximityMs);
        return [{lane, rowCount: layout.rowCount, runs: layout.runs}];
    }), [lanes, origin, range, proximityMs]);
    const ticks = rangeTicks(range.start, range.end, tickStep(range.end - range.start));

    return (
        <div className="flex flex-col gap-2 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
                <span className="flex flex-col">
                    <span className="text-sm font-medium">Detail {dateTimeLabel.format(new Date(range.start))} → {timeLabel.format(new Date(range.end))}</span>
                    {truncated && <span className="text-muted-foreground text-xs">The detail shows at most 6 hours: drag a shorter range to see another part.</span>}
                </span>
                <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close detail"><X/></Button>
            </div>
            {visibleLanes.length === 0 ? (
                <p className="text-muted-foreground py-6 text-center text-sm">No backup in this range</p>
            ) : (
                <div className="overflow-x-auto">
                    <div className="grid min-w-[36rem] grid-cols-[var(--label)_minmax(0,1fr)] [--label:9rem] sm:[--label:14rem]">
                        <div/>
                        <div className="relative h-6 border-b">
                            {ticks.map((tick) => (
                                <span key={tick} className="text-muted-foreground absolute top-1 -translate-x-1/2 text-xs" style={{left: `${percent(tick, range.start, range.end)}%`}}>
                                    {timeLabel.format(new Date(tick))}
                                </span>
                            ))}
                        </div>
                        {visibleLanes.map(({lane, rowCount, runs}) => (
                            <div key={lane.agentId} className="contents">
                                <div className="flex min-w-0 flex-col justify-center border-b py-2 pr-3">
                                    <span className="truncate text-sm font-medium">{lane.agentName}</span>
                                    <span className="text-muted-foreground truncate text-xs">{lane.agentTimezone ?? "UTC (timezone unknown)"}</span>
                                </div>
                                <div className="relative border-b" style={{minHeight: rowCount * ROW_HEIGHT + 8}}>
                                    {ticks.map((tick) => (
                                        <span key={tick} className="absolute inset-y-0 border-l border-dashed" style={{left: `${percent(tick, range.start, range.end)}%`}}/>
                                    ))}
                                    {runs.map((run) => <RunBlock key={run.key} run={run} row={run.row} range={range} viewer={viewer}/>)}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};
