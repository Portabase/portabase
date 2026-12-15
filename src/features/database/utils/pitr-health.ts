import type {LogStreamHealth} from "@/db/schema/19_log-archive";

type StreamState = "starting" | "streaming" | "stalled" | "broken" | "stopped" | "off";

export type Freshness =
    | { kind: "upToDate"; checkedAt: Date; lastCommitAt: Date | null }
    | { kind: "pending"; since: Date | null }
    | { kind: "unknown"; reason: "stale" | "stalled" | "broken" | "starting"; since: Date | null }
    | { kind: "legacy"; lastShippedAt: Date | null }
    | { kind: "off" };

type SlotHealth = NonNullable<LogStreamHealth["slot"]>;

export const slotKeepLimit = (slot: SlotHealth) => (slot.keepLimit !== null && slot.keepLimit > 0 ? slot.keepLimit : null);

export function headroomRatio(health: LogStreamHealth): number | null {
    if (!health.slot) return null;
    const keepLimit = slotKeepLimit(health.slot);
    if (keepLimit === null) return 0;
    return Math.max(0, health.slot.safeWalSize ?? 0) / keepLimit;
}

const MIN_STALE_SECONDS = 180;
const STALE_TICKS = 3;

export function pitrFreshness(input: {
    pitrEnabled: boolean;
    state: StreamState;
    health: LogStreamHealth | null;
    lastShippedAt: Date | null;
    lastCommitAt: Date | null;
    shipSeconds: number;
    now: Date;
}): Freshness {
    if (!input.pitrEnabled || input.state === "stopped" || input.state === "off") return {kind: "off"};
    if (input.state !== "streaming") return {kind: "unknown", reason: input.state, since: null};
    if (!input.health) return {kind: "legacy", lastShippedAt: input.lastShippedAt};
    const checkedAt = new Date(input.health.checkedAt);
    const staleAfterMs = Math.max(STALE_TICKS * input.shipSeconds, MIN_STALE_SECONDS) * 1000;
    if (input.now.getTime() - checkedAt.getTime() > staleAfterMs) return {kind: "unknown", reason: "stale", since: checkedAt};
    if (input.health.pendingCommits) return {kind: "pending", since: input.lastCommitAt};
    return {kind: "upToDate", checkedAt, lastCommitAt: input.lastCommitAt};
}

export const growthWarning = (baseScheduled: boolean, retentionSet: boolean): string | null => {
    if (!baseScheduled && !retentionSet) return "No base schedule and no retention policy: WAL is kept forever";
    if (!retentionSet) return "No retention policy: bases and WAL are kept forever";
    if (!baseScheduled) return "No automatic base backup: WAL to replay grows until the next backup";
    return null;
};
