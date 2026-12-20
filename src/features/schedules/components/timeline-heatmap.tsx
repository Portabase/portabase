"use client";

import {memo, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent} from "react";
import {dayLabel, runsBetween, timeLabel} from "@/features/schedules/components/timeline-format";
import type {TimelineLane} from "@/features/schedules/types";

export type HeatmapRange = {start: number; end: number};

const HEAT_COLORS = [
    "color-mix(in oklab, var(--muted) 60%, transparent)",
    "oklch(82.8% 0.111 230.318 / 0.75)",
    "oklch(82.8% 0.189 84.429)",
    "oklch(57.7% 0.245 27.325)",
];

const LEGEND = [
    {level: 1, label: "Backups, no collision"},
    {level: 2, label: "Collision"},
    {level: 3, label: "3+ at once"},
];

const ZOOM_PADDING_MS = 30 * 60_000;
const BUCKET_STEPS: Record<string, number> = {ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity};

export const HeatLegend = () => (
    <span className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
        {LEGEND.map(({level, label}) => (
            <span key={level} className="flex items-center gap-1">
                <span className="inline-block size-3 rounded-[2px]" style={{background: HEAT_COLORS[level]}}/>
                {label}
            </span>
        ))}
    </span>
);

function heatBackground(heat: number[]): string {
    const stops: string[] = [];
    let from = 0;
    for (let bucket = 1; bucket <= heat.length; bucket++) {
        if (bucket < heat.length && heat[bucket] === heat[from]) continue;
        stops.push(`${HEAT_COLORS[heat[from]]} ${(from / heat.length) * 100}% ${(bucket / heat.length) * 100}%`);
        from = bucket;
    }
    return `linear-gradient(to right, ${stops.join(", ")})`;
}

const bucketBox = (first: number, last: number, bucketCount: number) => ({
    left: `${(first / bucketCount) * 100}%`,
    width: `${((last - first + 1) / bucketCount) * 100}%`,
});

type Cell = {lane: number; bucket: number};
type Drag = {from: number; to: number; pointer: string};

type LaneHandlers = {
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
    onFocus: (event: FocusEvent<HTMLButtonElement>) => void;
};

const LaneRow = memo(({lane, laneIndex, buttonId, focusable, bucketCount, cursorBucket, handlers}: {
    lane: TimelineLane;
    laneIndex: number;
    buttonId: string;
    focusable: boolean;
    bucketCount: number;
    cursorBucket: number | null;
    handlers: LaneHandlers;
}) => {
    const notes = [
        lane.agentTimezone ?? "UTC (timezone unknown)",
        `${lane.sourceCount} source${lane.sourceCount === 1 ? "" : "s"}`,
        lane.foreignCount > 0 && `${lane.foreignCount} from other organizations`,
        lane.hiddenFrequent > 0 && `${lane.hiddenFrequent} frequent hidden`,
        lane.veryFrequent > 0 && `${lane.veryFrequent} every few minutes, not drawn`,
        lane.unreadable > 0 && `${lane.unreadable} unreadable schedule${lane.unreadable === 1 ? "" : "s"}`,
    ].filter(Boolean).join(" · ");
    const peak = Math.max(0, ...lane.heat);
    return (
        <>
            <div className="bg-background sticky left-0 z-10 flex min-w-0 flex-col justify-center border-b px-3 py-1.5">
                <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium">{lane.agentName}</span>
                    {lane.collisionCount > 0 && (
                        <span className="shrink-0 rounded-sm bg-amber-400/30 px-1 text-[10px] text-amber-800">{lane.collisionCount}</span>
                    )}
                </span>
                <span className="text-muted-foreground truncate text-xs" title={notes}>{notes}</span>
            </div>
            <div className="flex items-center border-b py-1.5">
                <button
                    id={buttonId}
                    type="button"
                    data-lane={laneIndex}
                    tabIndex={focusable ? 0 : -1}
                    aria-label={`${lane.agentName}: ${lane.collisionCount} collision${lane.collisionCount === 1 ? "" : "s"}${peak >= 3 ? ", 3 or more backups at once" : ""}. Left and right arrows move in time, up and down change agent, Enter zooms in.`}
                    className="focus-visible:ring-ring relative h-5 w-full cursor-pointer touch-manipulation outline-none focus-visible:ring-2"
                    style={{
                        backgroundImage: `repeating-linear-gradient(to right, transparent 0 calc(100% / ${bucketCount} - 1px), var(--background) 0 calc(100% / ${bucketCount})), ${heatBackground(lane.heat)}`,
                    }}
                    onPointerMove={handlers.onPointerMove}
                    onPointerDown={handlers.onPointerDown}
                    onPointerUp={handlers.onPointerUp}
                    onKeyDown={handlers.onKeyDown}
                    onFocus={handlers.onFocus}
                >
                    {cursorBucket !== null && (
                        <span
                            className="ring-foreground pointer-events-none absolute inset-y-0 ring-2"
                            style={{left: `${(cursorBucket / bucketCount) * 100}%`, width: `calc(100% / ${bucketCount} - 1px)`}}
                        />
                    )}
                </button>
            </div>
        </>
    );
});
LaneRow.displayName = "LaneRow";

export const TimelineHeatmap = ({lanes, origin, bucketStart, bucketMs, bucketCount, labelAt, selection, onSelect}: {
    lanes: TimelineLane[];
    origin: number;
    bucketStart: number;
    bucketMs: number;
    bucketCount: number;
    labelAt: (time: number) => boolean;
    selection: HeatmapRange | null;
    onSelect: (range: HeatmapRange) => void;
}) => {
    const [cursor, setCursor] = useState<Cell | null>(null);
    const [focusedLane, setFocusedLane] = useState(0);
    const [drag, setDrag] = useState<Drag | null>(null);
    const idPrefix = useId();
    const live = useRef({cursor, drag, laneCount: lanes.length, bucketStart, bucketMs, bucketCount, onSelect});
    useEffect(() => {
        live.current = {cursor, drag, laneCount: lanes.length, bucketStart, bucketMs, bucketCount, onSelect};
    });

    const bucketTime = (bucket: number) => bucketStart + bucket * bucketMs;
    const labels = useMemo(
        () => Array.from({length: bucketCount}, (_, bucket) => bucket).filter((bucket) => labelAt(bucketStart + bucket * bucketMs)),
        [bucketCount, bucketStart, bucketMs, labelAt],
    );

    const handlers = useMemo((): LaneHandlers => {
        const cellAt = (event: PointerEvent<HTMLButtonElement>): Cell => {
            const box = event.currentTarget.getBoundingClientRect();
            const {bucketCount: count} = live.current;
            return {
                lane: Number(event.currentTarget.dataset.lane),
                bucket: Math.min(count - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * count))),
            };
        };
        const zoomOn = (first: number, last: number) => {
            const {bucketStart: start, bucketMs: size, onSelect: select} = live.current;
            select(first === last
                ? {start: start + first * size - ZOOM_PADDING_MS, end: start + (first + 1) * size + ZOOM_PADDING_MS}
                : {start: start + first * size, end: start + (last + 1) * size});
        };
        return {
            onPointerMove: (event) => {
                const cell = cellAt(event);
                const {cursor: current, drag: dragging} = live.current;
                if (current?.lane !== cell.lane || current.bucket !== cell.bucket) setCursor(cell);
                if (dragging?.pointer === "mouse" && dragging.to !== cell.bucket) setDrag({...dragging, to: cell.bucket});
            },
            onPointerDown: (event) => {
                setDrag({from: cellAt(event).bucket, to: cellAt(event).bucket, pointer: event.pointerType});
            },
            onPointerUp: (event) => {
                const cell = cellAt(event);
                const {drag: dragging} = live.current;
                if (dragging && (dragging.pointer === "mouse" || cell.bucket === dragging.from)) {
                    zoomOn(Math.min(dragging.from, dragging.to), Math.max(dragging.from, dragging.to));
                }
                setDrag(null);
            },
            onKeyDown: (event) => {
                const laneIndex = Number(event.currentTarget.dataset.lane);
                const {cursor: current, bucketCount: count, laneCount} = live.current;
                const position = current?.lane === laneIndex ? current : {lane: laneIndex, bucket: 0};
                if (event.key in BUCKET_STEPS) {
                    event.preventDefault();
                    setCursor({...position, bucket: Math.min(count - 1, Math.max(0, position.bucket + BUCKET_STEPS[event.key]))});
                } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    const next = Math.min(laneCount - 1, Math.max(0, laneIndex + (event.key === "ArrowUp" ? -1 : 1)));
                    setCursor({lane: next, bucket: position.bucket});
                    document.getElementById(`${idPrefix}-${next}`)?.focus();
                } else if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    zoomOn(position.bucket, position.bucket);
                } else if (event.key === "Escape") {
                    setCursor(null);
                }
            },
            onFocus: (event) => {
                const laneIndex = Number(event.currentTarget.dataset.lane);
                const {cursor: current} = live.current;
                setFocusedLane(laneIndex);
                if (current?.lane !== laneIndex) setCursor({lane: laneIndex, bucket: current?.bucket ?? 0});
            },
        };
    }, [idPrefix]);

    const cursorLane = cursor ? lanes[cursor.lane] : null;
    const readout = (() => {
        if (!cursor || !cursorLane) return "Hover a row, or focus it with Tab and use the arrow keys, to see what runs; click, press Enter or drag across hours to zoom in.";
        const start = bucketTime(cursor.bucket);
        const end = bucketTime(cursor.bucket + 1);
        const runs = runsBetween(cursorLane, origin, start, end).sort((first, second) => first.start - second.start);
        const hours = `${timeLabel.format(new Date(start))}–${timeLabel.format(new Date(end))}`;
        const period = `${cursorLane.agentName} · ${bucketMs < 3_600_000 ? hours : `${dayLabel.format(new Date(start))} ${hours}`}`;
        if (runs.length === 0) return `${period} · no backup`;
        const level = cursorLane.heat[cursor.bucket];
        const state = level >= 3 ? "3 or more at once" : level === 2 ? "collision" : "no collision";
        return `${period} · ${runs.length} backup${runs.length === 1 ? "" : "s"}, ${state}: ${runs.map((run) => `${run.source.databaseName} ${timeLabel.format(new Date(run.start))}`).join(", ")}`;
    })();

    const highlighted = drag
        ? {first: Math.min(drag.from, drag.to), last: Math.max(drag.from, drag.to)}
        : selection
            ? {
                first: Math.max(0, Math.floor((selection.start - bucketStart) / bucketMs)),
                last: Math.min(bucketCount - 1, Math.ceil((selection.end - bucketStart) / bucketMs) - 1),
            }
            : null;

    return (
        <div className="flex flex-col gap-2">
            <p className="text-muted-foreground min-h-5 truncate text-xs" aria-live="polite" title={readout}>{readout}</p>
            <div
                className="overflow-x-auto rounded-md border"
                onPointerLeave={() => { setCursor(null); setDrag(null); }}
                onPointerCancel={() => setDrag(null)}
            >
                <div
                    className="grid grid-cols-[var(--label)_minmax(0,1fr)] select-none [--label:9rem] sm:[--label:14rem]"
                    style={{minWidth: `calc(var(--label) + ${bucketCount * 5}px)`}}
                >
                    <div className="bg-background text-muted-foreground sticky left-0 z-10 border-b px-3 py-2 text-xs">Agent</div>
                    <div className="relative h-8 border-b">
                        {highlighted && (
                            <span className="border-primary bg-primary/10 absolute inset-y-0 border-b-2" style={bucketBox(highlighted.first, highlighted.last, bucketCount)}/>
                        )}
                        {labels.map((bucket) => (
                            <span key={bucket} className="text-muted-foreground absolute top-2 text-xs whitespace-nowrap" style={{left: `${(bucket / bucketCount) * 100}%`}}>
                                {(bucketMs < 3_600_000 ? timeLabel : dayLabel).format(new Date(bucketTime(bucket)))}
                            </span>
                        ))}
                    </div>
                    {lanes.map((lane, laneIndex) => (
                        <LaneRow
                            key={lane.agentId}
                            lane={lane}
                            laneIndex={laneIndex}
                            buttonId={`${idPrefix}-${laneIndex}`}
                            focusable={laneIndex === Math.min(focusedLane, lanes.length - 1)}
                            bucketCount={bucketCount}
                            cursorBucket={cursor?.lane === laneIndex ? cursor.bucket : null}
                            handlers={handlers}
                        />
                    ))}
                </div>
            </div>
        </div>
    );
};
