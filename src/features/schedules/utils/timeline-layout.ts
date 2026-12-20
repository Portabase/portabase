import {nextRuns} from "@/features/database/utils/cron-schedule";

type LaneRun = {key: string; start: number; end: number};

export function layoutLane<Run extends LaneRun>(runs: Run[], proximityMs: number): {runs: (Run & {row: number})[]; rowCount: number} {
    const rowEnds: number[] = [];
    const placed = [...runs].sort((first, second) => first.start - second.start).map((run) => {
        let row = rowEnds.findIndex((rowEnd) => rowEnd <= run.start);
        if (row === -1) {
            row = rowEnds.length;
            rowEnds.push(run.end + proximityMs);
        } else {
            rowEnds[row] = run.end + proximityMs;
        }
        return {...run, row};
    });
    return {runs: placed, rowCount: rowEnds.length};
}

export type SourceRun = {source: string; start: number; end: number; foreign?: boolean};

const longestRun = (runs: {start: number; end: number}[]) => runs.reduce((longest, run) => Math.max(longest, run.end - run.start), 0);
type ConflictSpan = [start: number, end: number];

const byStart = (runs: SourceRun[]) => runs.map((_, index) => index).sort((first, second) => runs[first].start - runs[second].start || runs[first].source.localeCompare(runs[second].source));

export function findConflicts(runs: SourceRun[], proximityMs: number): {conflicted: boolean[]; spans: ConflictSpan[]} {
    const conflicted = runs.map(() => false);
    const spans: ConflictSpan[] = [];
    const active: number[] = [];
    for (const index of byStart(runs)) {
        const current = runs[index];
        let kept = 0;
        let spanStart = Number.POSITIVE_INFINITY;
        let spanEnd = Number.NEGATIVE_INFINITY;
        for (const other of active) {
            const earlier = runs[other];
            if (earlier.end + proximityMs <= current.start) continue;
            active[kept++] = other;
            if (earlier.source === current.source || (earlier.foreign && current.foreign)) continue;
            conflicted[index] = true;
            conflicted[other] = true;
            spanStart = Math.min(spanStart, Math.min(earlier.end, current.start));
            spanEnd = Math.max(spanEnd, current.start < earlier.end ? Math.min(earlier.end, current.end) : current.start);
        }
        active.length = kept;
        if (conflicted[index]) spans.push([spanStart, spanEnd]);
        active.push(index);
    }
    return {conflicted, spans};
}

function bucketCounts(runs: {start: number; end: number}[], windowStart: number, bucketMs: number, bucketCount: number): number[] {
    const events: [number, number][][] = Array.from({length: bucketCount}, () => []);
    for (const run of runs) {
        const end = Math.max(run.end, run.start + 1);
        const first = Math.max(0, Math.floor((run.start - windowStart) / bucketMs));
        const last = Math.min(bucketCount - 1, Math.floor((end - 1 - windowStart) / bucketMs));
        for (let bucket = first; bucket <= last; bucket++) {
            const bucketStart = windowStart + bucket * bucketMs;
            events[bucket].push([Math.max(run.start, bucketStart), 1], [Math.min(end, bucketStart + bucketMs), -1]);
        }
    }
    return events.map((bucketEvents) => {
        bucketEvents.sort((first, second) => first[0] - second[0] || first[1] - second[1]);
        let running = 0;
        let peak = 0;
        for (const [, delta] of bucketEvents) {
            running += delta;
            peak = Math.max(peak, running);
        }
        return peak;
    });
}

function mergedPerSource(runs: SourceRun[]): {start: number; end: number}[] {
    const bySource = new Map<string, SourceRun[]>();
    for (const run of runs) bySource.set(run.source, [...(bySource.get(run.source) ?? []), run]);
    return [...bySource.values()].flatMap((sourceRuns) => {
        const merged: {start: number; end: number}[] = [];
        for (const run of [...sourceRuns].sort((first, second) => first.start - second.start)) {
            const last = merged.at(-1);
            if (last && run.start <= last.end) last.end = Math.max(last.end, run.end);
            else merged.push({start: run.start, end: run.end});
        }
        return merged;
    });
}

export function heatLevels(runs: SourceRun[], spans: ConflictSpan[], bucketStart: number, bucketMs: number, bucketCount: number): number[] {
    const peaks = bucketCounts(mergedPerSource(runs), bucketStart, bucketMs, bucketCount);
    const touched = peaks.map(() => false);
    for (const [start, end] of spans) {
        const first = Math.floor((start - bucketStart) / bucketMs);
        const last = end > start ? Math.floor((end - 1 - bucketStart) / bucketMs) : first;
        for (let bucket = Math.max(0, first); bucket <= Math.min(bucketCount - 1, last); bucket++) touched[bucket] = true;
    }
    return peaks.map((peak, bucket) => (touched[bucket] && peak > 0 ? (peak >= 3 ? 3 : 2) : Math.min(peak, 1)));
}

type CollisionGroup = {sources: string[]; occurrences: ConflictSpan[]};

export function groupCollisions(runs: SourceRun[], conflicted: boolean[], proximityMs: number): CollisionGroup[] {
    const clusters: {end: number; start: number; runs: SourceRun[]}[] = [];
    for (const index of byStart(runs)) {
        if (!conflicted[index]) continue;
        const run = runs[index];
        const current = clusters.at(-1);
        if (current && run.start < current.end + proximityMs) {
            current.runs.push(run);
            current.end = Math.max(current.end, run.end);
        } else {
            clusters.push({start: run.start, end: run.end, runs: [run]});
        }
    }

    const groups = new Map<string, CollisionGroup>();
    for (const cluster of clusters) {
        if (cluster.runs.every((run) => run.foreign)) continue;
        const sources = [...new Set(cluster.runs.map((run) => run.source))];
        const key = [...sources].sort().join("\u0000");
        const group = groups.get(key) ?? {sources, occurrences: []};
        group.occurrences.push([cluster.start, cluster.end]);
        groups.set(key, group);
    }

    return [...groups.values()].sort(compareCollisions);
}

const longest = (group: CollisionGroup) => longestRun(group.occurrences.map(([start, end]) => ({start, end})));

export const compareCollisions = (first: CollisionGroup, second: CollisionGroup) =>
    second.sources.length - first.sources.length
    || second.occurrences.length - first.occurrences.length
    || longest(second) - longest(first)
    || first.occurrences[0][0] - second.occurrences[0][0];

const MOVABLE_CRON = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+(\S+)$/;

export function movableTime(cron: string): {hour: number; minute: number; dayOfWeek: string} | null {
    const match = MOVABLE_CRON.exec(cron.trim());
    if (!match) return null;
    const [, minute, hour, dayOfWeek] = match;
    return Number(hour) < 24 && Number(minute) < 60 ? {hour: Number(hour), minute: Number(minute), dayOfWeek} : null;
}

export const cronAt = (dayOfWeek: string, hour: number, minute: number) => `${minute} ${hour} * * ${dayOfWeek}`;

export type MoveSuggestion = {hour: number; minute: number; cron: string; nextStart: number};

const SLOT_STEP_MINUTES = 5;
const SLOT_RANGE_MINUTES = 120;
const DAY_MINUTES = 1440;

class BusyIndex {
    private runs: SourceRun[];
    private longest: number;

    constructor(runs: SourceRun[]) {
        this.runs = [...runs].sort((first, second) => first.start - second.start);
        this.longest = longestRun(this.runs);
    }

    of(source: string) {
        return this.runs.filter((run) => run.source === source);
    }

    clashes(candidate: {start: number; end: number}, source: string, proximityMs: number) {
        const lowest = candidate.start - this.longest - proximityMs;
        let low = 0;
        let high = this.runs.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (this.runs[middle].start < lowest) low = middle + 1;
            else high = middle;
        }
        for (let index = low; index < this.runs.length && this.runs[index].start < candidate.end + proximityMs; index++) {
            const run = this.runs[index];
            if (run.source !== source && candidate.start < run.end + proximityMs) return true;
        }
        return false;
    }

    add(runs: SourceRun[]) {
        this.runs = [...this.runs, ...runs].sort((first, second) => first.start - second.start);
        this.longest = Math.max(this.longest, longestRun(runs));
    }
}

export function planMoves({groups, movable, busy, proximityMs, from, horizonDays, timeZone}: {
    groups: {sources: string[]}[];
    movable: Map<string, {cron: string; durationMs: number}>;
    busy: SourceRun[];
    proximityMs: number;
    from: number;
    horizonDays: number;
    timeZone: string;
}): Map<string, MoveSuggestion | null> {
    const index = new BusyIndex(busy);
    const decided = new Set<string>();
    const moves = new Map<string, MoveSuggestion | null>();
    const horizonEnd = from + horizonDays * 86_400_000;
    const startsByCron = new Map<string, number[]>();
    const expand = (cron: string, source: string, durationMs: number): SourceRun[] => {
        let starts = startsByCron.get(cron);
        if (!starts) {
            starts = nextRuns(cron, new Date(from), horizonDays * 2 + 2, horizonDays + 1, timeZone).map((date) => date.getTime()).filter((start) => start < horizonEnd);
            startsByCron.set(cron, starts);
        }
        return starts.map((start) => ({source, start, end: start + durationMs}));
    };
    const isClear = (runs: SourceRun[], source: string) => runs.every((run) => !index.clashes(run, source, proximityMs));

    for (const group of groups) {
        const pending = group.sources.filter((source) => !decided.has(source));
        if (pending.length === 0) continue;
        const anchored = group.sources.some((source) => decided.has(source) || !movable.has(source));
        const anchor = anchored ? null : pending[0];
        for (const source of pending) {
            decided.add(source);
            const schedule = movable.get(source);
            const time = schedule ? movableTime(schedule.cron) : null;
            if (!schedule || !time || source === anchor || isClear(index.of(source), source)) continue;
            const original = time.hour * 60 + time.minute;
            const daily = time.dayOfWeek === "*";
            let suggestion: MoveSuggestion | null = null;
            for (let step = SLOT_STEP_MINUTES; step <= SLOT_RANGE_MINUTES && !suggestion; step += SLOT_STEP_MINUTES) {
                for (const offset of [step, -step]) {
                    const shifted = original + offset;
                    if (!daily && (shifted < 0 || shifted >= DAY_MINUTES)) continue;
                    const minutes = (shifted + DAY_MINUTES) % DAY_MINUTES;
                    const cron = cronAt(time.dayOfWeek, Math.floor(minutes / 60), minutes % 60);
                    const runs = expand(cron, source, schedule.durationMs);
                    if (runs.length > 0 && isClear(runs, source)) {
                        suggestion = {hour: Math.floor(minutes / 60), minute: minutes % 60, cron, nextStart: runs[0].start};
                        index.add(runs);
                        break;
                    }
                }
            }
            moves.set(source, suggestion);
        }
    }
    return moves;
}
