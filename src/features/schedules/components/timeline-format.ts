import {RUN_CONFLICT, RUN_FULL, type TimelineLane, type TimelineSource} from "@/features/schedules/types";

export const timeLabel = new Intl.DateTimeFormat("en-GB", {hour: "2-digit", minute: "2-digit"});
export const dayLabel = new Intl.DateTimeFormat("en-GB", {weekday: "short", day: "2-digit", month: "2-digit"});
export const dateTimeLabel = new Intl.DateTimeFormat("en-GB", {weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"});

export const percent = (value: number, rangeStart: number, rangeEnd: number) => ((value - rangeStart) / (rangeEnd - rangeStart)) * 100;

export function rangeTicks(rangeStart: number, rangeEnd: number, stepMs: number): number[] {
    const ticks: number[] = [];
    for (let tick = Math.ceil(rangeStart / stepMs) * stepMs; tick < rangeEnd; tick += stepMs) ticks.push(tick);
    return ticks;
}

export const clockLabel = (hour: number, minute: number) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

export type DecodedRun = {key: string; source: TimelineSource; start: number; end: number; conflict: boolean; full: boolean};

export const runsBetween = (lane: TimelineLane, origin: number, rangeStart: number, rangeEnd: number): DecodedRun[] =>
    lane.sources.flatMap((source) => source.runs.flatMap(([startMinute, durationSeconds, flags]) => {
        const start = origin + startMinute * 60_000;
        const end = start + durationSeconds * 1000;
        if (start >= rangeEnd || end <= rangeStart) return [];
        return [{key: `${source.key}:${startMinute}`, source, start, end, conflict: (flags & RUN_CONFLICT) !== 0, full: (flags & RUN_FULL) !== 0}];
    }));
