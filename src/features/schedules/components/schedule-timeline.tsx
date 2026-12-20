"use client";

import {useCallback, useMemo, useRef, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {CircleCheck, TriangleAlert} from "lucide-react";
import {Tabs, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Checkbox} from "@/components/ui/checkbox";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {fetchScheduleTimelineAction} from "@/features/schedules/actions/timeline.action";
import type {ScheduleScope} from "@/features/schedules/actions/schedules.schema";
import {HeatLegend, TimelineHeatmap, type HeatmapRange} from "@/features/schedules/components/timeline-heatmap";
import {TimelineDetail} from "@/features/schedules/components/timeline-detail";
import {TimelineCollisions} from "@/features/schedules/components/timeline-collisions";
import type {ScheduleTimeline as ScheduleTimelineData, ScheduleViewer, TimelineCollision} from "@/features/schedules/types";

type WindowHours = 24 | 168;
type ProximityMinutes = 0 | 5 | 15 | 30;
type SortOrder = "collisions" | "name";

const PROXIMITY_OPTIONS: ProximityMinutes[] = [0, 5, 15, 30];
const WINDOW_LABELS: Record<WindowHours, string> = {24: "24 h", 168: "7 days"};
const HOUR_MS = 3_600_000;
const MIN_ZOOM_MS = 30 * 60_000;
const MAX_ZOOM_MS = 6 * HOUR_MS;

type Selection = {range: HeatmapRange; truncated: boolean};

const clampRange = (range: HeatmapRange): Selection => {
    const length = Math.min(Math.max(range.end - range.start, MIN_ZOOM_MS), MAX_ZOOM_MS);
    return {range: {start: range.start, end: range.start + length}, truncated: range.end - range.start > MAX_ZOOM_MS};
};

const Summary = ({timeline, windowHours}: {timeline: ScheduleTimelineData; windowHours: WindowHours}) =>
    timeline.collisions.length === 0 ? (
        <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
            <CircleCheck className="size-4 text-green-600"/>
            No overlaps in the next {WINDOW_LABELS[windowHours]}
        </span>
    ) : (
        <span className="flex items-center gap-1.5 text-sm text-amber-700">
            <TriangleAlert className="size-4"/>
            {timeline.collisions.length} collision{timeline.collisions.length > 1 ? "s" : ""} on {timeline.agentsWithConflicts} agent{timeline.agentsWithConflicts > 1 ? "s" : ""} in the next {WINDOW_LABELS[windowHours]}
        </span>
    );

export const ScheduleTimeline = ({scope, viewer}: {scope: ScheduleScope; viewer: ScheduleViewer}) => {
    const [windowHours, setWindowHours] = useState<WindowHours>(24);
    const [proximityMinutes, setProximityMinutes] = useState<ProximityMinutes>(5);
    const [includeFrequent, setIncludeFrequent] = useState(false);
    const [sortOrder, setSortOrder] = useState<SortOrder>("collisions");
    const [onlyCollisions, setOnlyCollisions] = useState(false);
    const [search, setSearch] = useState("");
    const [selection, setSelection] = useState<Selection | null>(null);
    const detailRef = useRef<HTMLDivElement>(null);

    const query = useQuery({
        queryKey: ["schedule-timeline", scope, windowHours, proximityMinutes, includeFrequent],
        queryFn: async () => (await fetchScheduleTimelineAction({scope, windowHours, proximityMinutes, includeFrequent}))?.data ?? null,
        refetchInterval: 30_000,
    });
    const timeline = query.data;

    const lanes = useMemo(() => {
        const searchText = search.trim().toLowerCase();
        return (timeline?.lanes ?? [])
            .filter((lane) => !onlyCollisions || lane.collisionCount > 0)
            .filter((lane) => !searchText || lane.agentName.toLowerCase().includes(searchText))
            .sort((first, second) => (sortOrder === "collisions" ? second.collisionCount - first.collisionCount : 0) || first.agentName.localeCompare(second.agentName));
    }, [timeline, onlyCollisions, search, sortOrder]);

    const collisions = useMemo(() => {
        const shown = new Set(lanes.map((lane) => lane.agentId));
        return (timeline?.collisions ?? []).filter((collision) => shown.has(collision.agentId));
    }, [timeline, lanes]);

    const labelAt = useCallback((time: number) => {
        const date = new Date(time);
        return windowHours === 24 ? date.getMinutes() === 0 && date.getHours() % 3 === 0 : date.getHours() === 0;
    }, [windowHours]);

    const zoomTo = useCallback((range: HeatmapRange) => {
        setSelection(clampRange(range));
        requestAnimationFrame(() => detailRef.current?.scrollIntoView({behavior: "smooth", block: "nearest"}));
    }, []);
    const zoomToCollision = useCallback((collision: TimelineCollision) => {
        const [[start, end]] = collision.occurrences;
        zoomTo({start: start - MIN_ZOOM_MS, end: end + MIN_ZOOM_MS});
    }, [zoomTo]);

    return (
        <div className="flex flex-col gap-4 pt-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Tabs value={String(windowHours)} onValueChange={(value) => { setWindowHours(Number(value) as WindowHours); setSelection(null); }}>
                    <TabsList>
                        <TabsTrigger value="24">24 h</TabsTrigger>
                        <TabsTrigger value="168">7 days</TabsTrigger>
                    </TabsList>
                </Tabs>
                <span
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                    title="Two backups on the same agent collide when they overlap or when one starts less than this gap after the other ends."
                >
                    Minimum gap
                    <Select value={String(proximityMinutes)} onValueChange={(value) => setProximityMinutes(Number(value) as ProximityMinutes)}>
                        <SelectTrigger className="w-48" aria-label="Minimum gap between backups"><SelectValue/></SelectTrigger>
                        <SelectContent>
                            {PROXIMITY_OPTIONS.map((minutes) => (
                                <SelectItem key={minutes} value={String(minutes)}>{minutes === 0 ? "None (overlaps only)" : `${minutes} min`}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </span>
                <Label className="flex items-center gap-2 text-sm font-normal">
                    <Checkbox checked={includeFrequent} onCheckedChange={(checked) => setIncludeFrequent(checked === true)}/>
                    Include frequent schedules (hourly or more)
                </Label>
                <div className="ml-auto">{timeline && <Summary timeline={timeline} windowHours={windowHours}/>}</div>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Input className="w-56" placeholder="Search agent" value={search} onChange={(event) => setSearch(event.target.value)}/>
                <Select value={sortOrder} onValueChange={(value) => setSortOrder(value as SortOrder)}>
                    <SelectTrigger className="w-52"><SelectValue/></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="collisions">Most collisions first</SelectItem>
                        <SelectItem value="name">Agent name</SelectItem>
                    </SelectContent>
                </Select>
                <Label className="flex items-center gap-2 text-sm font-normal">
                    <Checkbox checked={onlyCollisions} onCheckedChange={(checked) => setOnlyCollisions(checked === true)}/>
                    Only agents with collisions
                </Label>
                <div className="ml-auto"><HeatLegend/></div>
            </div>

            {!timeline || timeline.lanes.length === 0 ? (
                <p className="text-muted-foreground rounded-md border py-10 text-center text-sm">
                    {query.isLoading ? "Loading…" : "No scheduled backups in this window"}
                </p>
            ) : lanes.length === 0 ? (
                <p className="text-muted-foreground rounded-md border py-10 text-center text-sm">No agent matches these filters</p>
            ) : (
                <TimelineHeatmap
                    lanes={lanes}
                    origin={timeline.origin}
                    bucketStart={timeline.bucketStart}
                    bucketMs={timeline.bucketMs}
                    bucketCount={timeline.bucketCount}
                    labelAt={labelAt}
                    selection={selection?.range ?? null}
                    onSelect={zoomTo}
                />
            )}

            <div ref={detailRef}>
                {selection && timeline && (
                    <TimelineDetail
                        lanes={lanes}
                        origin={timeline.origin}
                        range={selection.range}
                        truncated={selection.truncated}
                        proximityMs={proximityMinutes * 60_000}
                        viewer={viewer}
                        onClose={() => setSelection(null)}
                    />
                )}
            </div>

            {timeline && timeline.collisions.length > 0 && (
                <TimelineCollisions collisions={collisions} lanes={lanes} viewer={viewer} windowLabel={WINDOW_LABELS[windowHours]} onZoom={zoomToCollision}/>
            )}
        </div>
    );
};
