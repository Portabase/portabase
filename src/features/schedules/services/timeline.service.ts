import "server-only";
import {and, eq, inArray, isNotNull, lte, sql} from "drizzle-orm";
import {db} from "@/db";
import {backup} from "@/db/schema/07_database";
import {effectiveBackupCronOfRow} from "@/features/database/utils/policy-resolution";
import {nextRuns, parseCron, type CronFields} from "@/features/database/utils/cron-schedule";
import {startsNewChain} from "@/features/database/utils/physical-chain";
import {fullEveryDaysOf, lastFullBackupAt, loadScheduledSources, type ScheduledSource} from "@/features/schedules/services/upcoming.service";
import {
    compareCollisions,
    findConflicts,
    groupCollisions,
    heatLevels,
    movableTime,
    planMoves,
    type MoveSuggestion,
    type SourceRun,
} from "@/features/schedules/utils/timeline-layout";
import {RUN_CONFLICT, RUN_FULL, type ScheduleTimeline, type TimelineCollision, type TimelineLane, type TimelineRunTuple, type TimelineSource} from "@/features/schedules/types";

const DURATION_SAMPLE = 5;
const UNKNOWN_DURATION_MS = 60_000;
const FREQUENT_RUNS_PER_DAY = 24;
const MAX_DRAWN_RUNS_PER_DAY = 288;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SHORT_HORIZON_DAYS = 7;
const LONG_HORIZON_DAYS = 35;

type Estimates = {full: number | null; incremental: number | null};

function median(values: number[]): number {
    const sorted = [...values].sort((first, second) => first - second);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function medianDurations(databaseIds: string[]): Promise<Map<string, Estimates>> {
    if (databaseIds.length === 0) return new Map();
    const ranked = db
        .select({
            databaseId: backup.databaseId,
            durationMs: backup.durationMs,
            startsChain: sql<boolean>`${backup.parentBackupId} IS NULL`.as("starts_chain"),
            rank: sql<number>`row_number() over (partition by ${backup.databaseId}, ${backup.parentBackupId} IS NULL order by ${backup.createdAt} desc)`.as("rank"),
        })
        .from(backup)
        .where(and(inArray(backup.databaseId, databaseIds), eq(backup.status, "success"), isNotNull(backup.durationMs)))
        .as("ranked");
    const rows = await db
        .select({databaseId: ranked.databaseId, durationMs: ranked.durationMs, startsChain: ranked.startsChain})
        .from(ranked)
        .where(lte(ranked.rank, DURATION_SAMPLE));
    const samples = new Map<string, {full: number[]; incremental: number[]}>();
    for (const row of rows) {
        if (row.durationMs === null) continue;
        const sample = samples.get(row.databaseId) ?? {full: [], incremental: []};
        (row.startsChain ? sample.full : sample.incremental).push(row.durationMs);
        samples.set(row.databaseId, sample);
    }
    return new Map([...samples].map(([databaseId, sample]) => [databaseId, {
        full: sample.full.length > 0 ? median(sample.full) : null,
        incremental: sample.incremental.length > 0 ? median(sample.incremental) : null,
    }]));
}

function fullRunFlags(source: ScheduledSource, occurrences: number[], lastFull: Date | null, now: number): boolean[] {
    if (source.backupEngine !== "physical") return occurrences.map(() => false);
    const fullEveryDays = fullEveryDaysOf(source);
    let chainStart = lastFull;
    let previous = lastFull ?? new Date(now);
    return occurrences.map((start) => {
        const run = new Date(start);
        const full = startsNewChain(run, {chainStart, previous, fullCron: source.fullBackupCron, fullEveryDays});
        if (full) {
            chainStart = run;
            previous = run;
        }
        return full;
    });
}

type Entry = {source: ScheduledSource; cron: string; foreign: boolean};

const repeatsWeekly = (fields: CronFields) => fields.dayOfMonthAny && fields.month.length === 12;

type LaneContext = {
    now: number;
    windowEnd: number;
    origin: number;
    bucketStart: number;
    bucketMs: number;
    bucketCount: number;
    proximityMs: number;
    includeFrequent: boolean;
    durations: Map<string, Estimates>;
    lastFulls: Map<string, Date>;
};

function busySources<Item extends {frequent: boolean; entry: Entry; estimates: Estimates}>(items: Item[]): Item[] {
    const seen = new Set<string>();
    return items.filter((item) => {
        if (!item.frequent || item.entry.source.backupEngine === "physical") return true;
        const signature = `${item.entry.cron}|${item.estimates.full}|${item.estimates.incremental}`;
        if (seen.has(signature)) return false;
        seen.add(signature);
        return true;
    });
}

function buildLane(entries: Entry[], context: LaneContext): {lane: TimelineLane; collisions: TimelineCollision[]} | null {
    const own = entries.filter((entry) => !entry.foreign);
    if (own.length === 0) return null;
    const {now, windowEnd, proximityMs} = context;
    const [{source: agentSource}] = own;
    const timeZone = agentSource.agentTimezone ?? "UTC";
    const estimatesOf = (entry: Entry): Estimates => context.durations.get(entry.source.databaseId) ?? {full: null, incremental: null};
    const lookbackMs = Math.min(DAY_MS, entries.reduce((longest, entry) => Math.max(longest, estimatesOf(entry).full ?? 0, estimatesOf(entry).incremental ?? 0), UNKNOWN_DURATION_MS));
    const parsed = entries.map((entry) => ({entry, fields: parseCron(entry.cron)}));
    const horizonDays = parsed.some(({fields}) => fields && !repeatsWeekly(fields)) ? LONG_HORIZON_DAYS : SHORT_HORIZON_DAYS;
    const windowDays = Math.ceil((windowEnd - now + lookbackMs) / DAY_MS);

    let hiddenFrequent = 0;
    let veryFrequent = 0;
    let unreadable = 0;
    let foreignIndex = 0;
    const classified = parsed.flatMap(({entry, fields}) => {
        if (!fields) {
            if (!entry.foreign) unreadable++;
            return [];
        }
        const runsPerDay = fields.minute.length * fields.hour.length;
        if (runsPerDay > MAX_DRAWN_RUNS_PER_DAY) {
            if (!entry.foreign) veryFrequent++;
            return [];
        }
        const frequent = runsPerDay >= FREQUENT_RUNS_PER_DAY;
        const hidden = frequent && !context.includeFrequent;
        if (hidden && !entry.foreign) hiddenFrequent++;
        return [{entry, fields, runsPerDay, frequent, hidden, estimates: estimatesOf(entry), key: entry.foreign ? `other-${foreignIndex++}` : entry.source.databaseId}];
    });

    const startsByCron = new Map<string, number[]>();
    const timedRuns = (item: (typeof classified)[number], from: number, days: number) => {
        const cacheKey = `${item.entry.cron}|${from}|${days}`;
        let occurrences = startsByCron.get(cacheKey);
        if (!occurrences) {
            occurrences = nextRuns(item.entry.cron, new Date(from), item.runsPerDay * (days + 1) + 1, days + 1, timeZone)
                .map((date) => date.getTime())
                .filter((start) => start < from + days * DAY_MS);
            startsByCron.set(cacheKey, occurrences);
        }
        const fullFlags = fullRunFlags(item.entry.source, occurrences, context.lastFulls.get(item.entry.source.databaseId) ?? null, now);
        return occurrences.map((start, index) => {
            const full = fullFlags[index];
            const durationMs = (full ? item.estimates.full ?? item.estimates.incremental : item.estimates.incremental ?? item.estimates.full) ?? UNKNOWN_DURATION_MS;
            return {start, end: start + durationMs, full};
        });
    };

    const drawn = classified.filter((item) => !item.hidden).map((item) => ({
        ...item,
        window: timedRuns(item, now - lookbackMs, windowDays + 1).filter((run) => run.start < windowEnd && run.end > now),
    }));

    const windowRuns = drawn.flatMap((item) => item.window.map((run): SourceRun => ({source: item.key, start: run.start, end: run.end, foreign: item.entry.foreign})));
    const {conflicted, spans} = findConflicts(windowRuns, proximityMs);
    const groups = groupCollisions(windowRuns, conflicted, proximityMs);
    const movable = new Map(drawn
        .filter((item) => !item.entry.foreign && !item.frequent && item.entry.source.backupEngine !== "physical" && movableTime(item.entry.cron))
        .map((item) => [item.key, {cron: item.entry.cron, durationMs: item.estimates.incremental ?? item.estimates.full ?? UNKNOWN_DURATION_MS}]));
    const moves: Map<string, MoveSuggestion | null> = groups.length === 0
        ? new Map()
        : planMoves({
            groups,
            movable,
            busy: busySources(classified).flatMap((item) => timedRuns(item, now, repeatsWeekly(item.fields) ? SHORT_HORIZON_DAYS : horizonDays)
                .map((run): SourceRun => ({source: item.key, start: run.start, end: run.end, foreign: item.entry.foreign}))),
            proximityMs,
            from: now,
            horizonDays,
            timeZone,
        });

    let offset = 0;
    const sources = drawn.map((item): TimelineSource => {
        const runs = item.window.map((run, index): TimelineRunTuple => [
            Math.round((run.start - context.origin) / MINUTE_MS),
            Math.max(1, Math.round((run.end - run.start) / 1000)),
            (conflicted[offset + index] ? RUN_CONFLICT : 0) | (run.full ? RUN_FULL : 0),
        ]);
        offset += item.window.length;
        if (item.entry.foreign) {
            return {
                key: item.key, foreign: true, databaseId: null, databaseName: "Another organization", projectId: null, projectName: null,
                organizationId: null, backupEngine: null, cron: null, fullBackupCron: null, fullEveryDays: null, inherited: false,
                frequent: item.frequent, estimatedMs: null, fullEstimatedMs: null, suggestion: null, noFreeSlot: false, runs,
            };
        }
        const {source} = item.entry;
        const move = moves.get(item.key);
        return {
            key: item.key,
            foreign: false,
            databaseId: source.databaseId,
            databaseName: source.databaseName,
            projectId: source.projectId,
            projectName: source.projectName,
            organizationId: source.organizationId,
            backupEngine: source.backupEngine,
            cron: item.entry.cron,
            fullBackupCron: source.fullBackupCron,
            fullEveryDays: fullEveryDaysOf(source),
            inherited: source.backupPolicy === null,
            frequent: item.frequent,
            estimatedMs: item.estimates.incremental ?? item.estimates.full,
            fullEstimatedMs: source.backupEngine === "physical" ? item.estimates.full : null,
            suggestion: move ?? null,
            noFreeSlot: move === null,
            runs,
        };
    }).filter((source) => source.runs.length > 0);

    return {
        lane: {
            agentId: agentSource.agentId,
            agentName: agentSource.agentName,
            agentTimezone: agentSource.agentTimezone,
            sourceCount: own.length,
            foreignCount: drawn.filter((item) => item.entry.foreign).length,
            hiddenFrequent,
            veryFrequent,
            unreadable,
            collisionCount: groups.length,
            heat: heatLevels(windowRuns, spans, context.bucketStart, context.bucketMs, context.bucketCount),
            sources,
        },
        collisions: groups.map((group) => ({
            key: `${agentSource.agentId}:${group.sources.join(",")}`,
            agentId: agentSource.agentId,
            sourceKeys: group.sources,
            occurrences: group.occurrences,
        })),
    };
}

export async function buildScheduleTimeline(
    organizationIds: string[] | null,
    windowHours: 24 | 168,
    proximityMinutes: 0 | 5 | 15 | 30,
    includeFrequent: boolean,
): Promise<ScheduleTimeline> {
    const now = Date.now();
    const windowEnd = now + windowHours * HOUR_MS;
    const bucketMs = windowHours === 24 ? 15 * MINUTE_MS : HOUR_MS;
    const bucketStart = Math.floor(now / bucketMs) * bucketMs;
    const bucketCount = Math.ceil((windowEnd - bucketStart) / bucketMs);
    const origin = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    const empty: ScheduleTimeline = {origin, bucketStart, bucketMs, bucketCount, lanes: [], collisions: [], agentsWithConflicts: 0};
    if (organizationIds?.length === 0) return empty;

    const own = await loadScheduledSources(organizationIds);
    if (own.length === 0) return empty;
    const ownOrganizations = new Set(organizationIds ?? []);
    const foreign = organizationIds
        ? (await loadScheduledSources(null, [...new Set(own.map((source) => source.agentId))])).filter((source) => !ownOrganizations.has(source.organizationId))
        : [];
    const entries = [...own.map((source) => ({source, foreign: false})), ...foreign.map((source) => ({source, foreign: true}))]
        .map(({source, foreign: isForeign}) => ({
            source,
            foreign: isForeign,
            cron: effectiveBackupCronOfRow(source).cron,
        }))
        .filter((entry): entry is Entry => entry.cron !== null);

    const [durations, lastFulls] = await Promise.all([
        medianDurations(entries.map(({source}) => source.databaseId)),
        lastFullBackupAt(entries.filter(({source}) => source.backupEngine === "physical").map(({source}) => source.databaseId)),
    ]);
    const byAgent = new Map<string, Entry[]>();
    for (const entry of entries) byAgent.set(entry.source.agentId, [...(byAgent.get(entry.source.agentId) ?? []), entry]);

    const context: LaneContext = {now, windowEnd, origin, bucketStart, bucketMs, bucketCount, proximityMs: proximityMinutes * MINUTE_MS, includeFrequent, durations, lastFulls};
    const built = [...byAgent.values()].flatMap((agentEntries) => buildLane(agentEntries, context) ?? []);
    const lanes = built.map(({lane}) => lane).sort((first, second) => first.agentName.localeCompare(second.agentName));
    const collisions = built
        .flatMap(({collisions: laneCollisions}) => laneCollisions)
        .sort((first, second) => compareCollisions({sources: first.sourceKeys, occurrences: first.occurrences}, {sources: second.sourceKeys, occurrences: second.occurrences}));

    return {...empty, lanes, collisions, agentsWithConflicts: lanes.filter((lane) => lane.collisionCount > 0).length};
}
