export type LogArchiveNode = {
    id: string;
    lineage: string;
    epoch: string;
    startPosition: bigint;
    endPosition: bigint;
    coveredUntil: Date;
    lastCommitAt: Date | null;
    status: string;
    deletedAt: Date | null;
    size?: number | null;
};

export type LogArchiveCopy = {
    logArchiveId: string;
    storageChannelId: string;
    status: string;
    presence: string;
    deletedAt: Date | null;
};

export type LogBase = {
    backupId: string;
    lineage: string;
    epoch: string | null;
    startPosition: bigint;
    endPosition: bigint;
    consistentAt: Date;
};

export type Stretch = { from: Date; to: Date };

export const ceilToSecond = (date: Date) => new Date(Math.ceil(date.getTime() / 1000) * 1000);

export const decideBatch = (
    cursor: { position: bigint; lineage: string } | null,
    batch: { lineage: string; startPosition: bigint; gap: boolean },
): { accept: true; gap: boolean; newLineage: boolean } | { accept: false } => {
    if (cursor === null) return { accept: true, gap: batch.gap, newLineage: false };
    if (cursor.lineage !== batch.lineage) return { accept: true, gap: false, newLineage: true };
    if (batch.startPosition === cursor.position) return { accept: true, gap: false, newLineage: false };
    if (batch.startPosition > cursor.position && batch.gap) return { accept: true, gap: true, newLineage: false };
    return { accept: false };
};

const historyOf = (node: { lineage: string; epoch: string | null }) => `${node.epoch}:${node.lineage}`;

const byPosition = (first: LogArchiveNode, second: LogArchiveNode) =>
    first.startPosition < second.startPosition ? -1 : first.startPosition > second.startPosition ? 1 : 0;

export const runsOnChannel = (archives: LogArchiveNode[], copies: LogArchiveCopy[], channelId: string) => {
    const archiveIds = new Set(
        copies
            .filter((copy) => copy.storageChannelId === channelId && copy.status === "success" && copy.presence !== "missing" && copy.deletedAt === null)
            .map((copy) => copy.logArchiveId),
    );
    const keptStarts = new Set<string>();
    const usable = archives
        .filter((archive) => archive.status === "success" && archive.deletedAt === null && archiveIds.has(archive.id))
        .sort((first, second) => byPosition(first, second) || (first.id < second.id ? -1 : first.id > second.id ? 1 : 0))
        .filter((archive) => {
            const start = `${historyOf(archive)}:${archive.startPosition}`;
            if (keptStarts.has(start)) return false;
            keptStarts.add(start);
            return true;
        });
    const runs: LogArchiveNode[][] = [];
    for (const archive of usable) {
        const lastRun = runs.find((run) => {
            const last = run[run.length - 1];
            return historyOf(last) === historyOf(archive) && last.endPosition === archive.startPosition;
        });
        if (lastRun) lastRun.push(archive);
        else runs.push([archive]);
    }
    return runs;
};

const anchorOf = (runs: LogArchiveNode[][], base: LogBase) => {
    if (base.epoch === null) return null;
    for (const run of runs) {
        const anchorIndex = run.findIndex(
            (archive) => historyOf(archive) === historyOf(base) && archive.startPosition <= base.endPosition && base.endPosition < archive.endPosition,
        );
        if (anchorIndex >= 0) return { run, anchorIndex };
    }
    return null;
};

const stretchOf = (runs: LogArchiveNode[][], base: LogBase): Stretch => {
    const anchor = anchorOf(runs, base);
    if (!anchor) return { from: base.consistentAt, to: base.consistentAt };
    const coveredUntil = anchor.run[anchor.run.length - 1].coveredUntil;
    return { from: base.consistentAt, to: coveredUntil > base.consistentAt ? coveredUntil : base.consistentAt };
};

export const restorableStretches = (bases: LogBase[], archives: LogArchiveNode[], copies: LogArchiveCopy[], channelId: string) => {
    const runs = runsOnChannel(archives, copies, channelId);
    const sorted = bases.map((base) => stretchOf(runs, base)).sort((first, second) => first.from.getTime() - second.from.getTime());
    const merged: Stretch[] = [];
    for (const stretch of sorted) {
        const last = merged[merged.length - 1];
        if (last && stretch.from <= last.to) {
            if (stretch.to > last.to) last.to = stretch.to;
        } else merged.push({ ...stretch });
    }
    return merged;
};

export const restorableUntil = (stretches: Stretch[]) =>
    stretches.reduce<Date | null>((latest, stretch) => (latest === null || stretch.to > latest ? stretch.to : latest), null);

export const sourceStretches = (channels: { stretches: { from: string; to: string }[] }[]) =>
    channels
        .flatMap((channel) => channel.stretches)
        .sort((first, second) => first.from.localeCompare(second.from))
        .reduce<{ from: string; to: string }[]>((merged, stretch) => {
            const last = merged[merged.length - 1];
            if (last && stretch.from <= last.to) {
                if (stretch.to > last.to) last.to = stretch.to;
                return merged;
            }
            merged.push({from: stretch.from, to: stretch.to});
            return merged;
        }, []);

export const sourceRestorableUntil = (channels: { restorableUntil: string | null }[]) =>
    channels.reduce<string | null>(
        (latest, channel) => (channel.restorableUntil !== null && (latest === null || channel.restorableUntil > latest) ? channel.restorableUntil : latest),
        null,
    );

export const selectForTarget = (
    bases: LogBase[],
    archives: LogArchiveNode[],
    copies: LogArchiveCopy[],
    channelId: string,
    targetAt: Date | null,
) => {
    const runs = runsOnChannel(archives, copies, channelId);
    const base = bases
        .map((candidate) => ({ candidate, stretch: stretchOf(runs, candidate) }))
        .filter(({ candidate, stretch }) => targetAt === null || (candidate.consistentAt <= targetAt && targetAt <= stretch.to))
        .sort((first, second) =>
            targetAt === null && first.stretch.to.getTime() !== second.stretch.to.getTime()
                ? second.stretch.to.getTime() - first.stretch.to.getTime()
                : second.candidate.consistentAt.getTime() - first.candidate.consistentAt.getTime(),
        )[0]?.candidate;
    if (!base) return null;
    const anchor = anchorOf(runs, base);
    if (!anchor) return { base, archives: [], recoveryTargetAt: null, endPosition: base.endPosition };
    const fromAnchor = anchor.run.slice(anchor.anchorIndex);
    const firstAfterTarget = targetAt === null ? -1 : fromAnchor.findIndex((archive) => archive.lastCommitAt !== null && archive.lastCommitAt > targetAt);
    const selected = firstAfterTarget >= 0 ? fromAnchor.slice(0, firstAfterTarget + 1) : fromAnchor;
    return {
        base,
        archives: selected,
        recoveryTargetAt: firstAfterTarget >= 0 ? targetAt : null,
        endPosition: selected[selected.length - 1].endPosition,
    };
};

export const nearestRestorable = (stretches: Stretch[], targetAt: Date) => {
    let before: Date | null = null;
    let after: Date | null = null;
    for (const stretch of stretches) {
        if (stretch.to < targetAt && (before === null || stretch.to > before)) before = stretch.to;
        if (stretch.from > targetAt && (after === null || stretch.from < after)) after = stretch.from;
    }
    return { before, after };
};

export const nearestRestorableOnChannels = (channels: { stretches: { from: string; to: string }[] }[], targetAt: Date) =>
    nearestRestorable(
        channels.flatMap((channel) => channel.stretches.map((stretch) => ({ from: new Date(stretch.from), to: new Date(stretch.to) }))),
        targetAt,
    );

export const expiredArchiveIds = (keptBases: LogBase[], archives: LogArchiveNode[], keepAfter: Date | null) => {
    const oldestEndByHistory = new Map<string, bigint>();
    for (const base of keptBases) {
        if (base.epoch === null) continue;
        const known = oldestEndByHistory.get(historyOf(base));
        if (known === undefined || base.endPosition < known) oldestEndByHistory.set(historyOf(base), base.endPosition);
    }
    const keptFromPosition = new Map<string, bigint>();
    if (keepAfter !== null) {
        for (const archive of [...archives].sort(byPosition)) {
            if (archive.coveredUntil > keepAfter && !keptFromPosition.has(historyOf(archive))) keptFromPosition.set(historyOf(archive), archive.startPosition);
        }
    }
    return archives
        .filter((archive) => {
            if (archive.deletedAt !== null) return false;
            const keptFrom = keptFromPosition.get(historyOf(archive));
            if (keptFrom !== undefined && archive.startPosition >= keptFrom) return false;
            const oldestEnd = oldestEndByHistory.get(historyOf(archive));
            return oldestEnd === undefined || archive.endPosition <= oldestEnd;
        })
        .map((archive) => archive.id);
};

export const channelName = (channel: { name: string; inPolicy: boolean }) =>
    channel.inPolicy ? channel.name : `${channel.name} · not in the current policy`;
