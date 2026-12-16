"use client";

import type { ReactNode } from "react";
import { Archive, HardDrive, History, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/common/status-badge";
import { InfoTooltip } from "@/features/stats/components/info-tooltip";
import { PitrRestoreDialog } from "@/features/database/components/pitr-restore-dialog";
import { PitrWindowBar } from "@/features/database/components/pitr-window-bar";
import type { PitrStatus } from "@/features/database/services/log-archive.service";
import { channelName, sourceRestorableUntil, sourceStretches } from "@/features/database/utils/log-window";
import { type Freshness, growthWarning, headroomRatio, pitrFreshness, slotKeepLimit } from "@/features/database/utils/pitr-health";
import { formatBytes } from "@/features/stats/utils/format-bytes";
import { formatLocalizedDate, timeAgo } from "@/utils/date-formatting";
import { formatDuration } from "@/utils/text";
import { cn } from "@/lib/utils";

const LOW_HEADROOM = 0.2;
const SLOT_LIMIT_COMMAND = "ALTER SYSTEM SET max_slot_wal_keep_size = '10GB'; SELECT pg_reload_conf();";

const LocalTime = ({ value }: { value: string }) => (
  <time dateTime={value} title={`UTC ${value}`} suppressHydrationWarning>
    {formatLocalizedDate(value, { seconds: true })}
  </time>
);

const Since = ({ value }: { value: string | Date }) => <span suppressHydrationWarning>{timeAgo(value)}</span>;

const Metric = ({
  title,
  icon,
  info,
  value,
  valueClassName,
  children,
}: {
  title: string;
  icon: ReactNode;
  info?: ReactNode;
  value: ReactNode;
  valueClassName?: string;
  children?: ReactNode;
}) => (
  <div className="flex min-w-0 flex-col gap-1">
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-1 text-sm font-medium">
        {title}
        {info}
      </span>
      {icon}
    </div>
    <div className={cn("text-2xl font-bold", valueClassName)}>{value}</div>
    <div className="text-muted-foreground flex flex-col gap-0.5 text-xs">{children}</div>
  </div>
);

const metricIcon = "h-4 w-4 shrink-0 text-muted-foreground";

const FRESHNESS_VALUES: Record<Freshness["kind"], string> = {
  upToDate: "Up to date",
  pending: "Pending",
  unknown: "Unknown",
  legacy: "Unknown",
  off: "Off",
};

const UNKNOWN_REASONS = {
  starting: "Streaming is starting",
  stalled: "Streaming is behind",
  broken: "Streaming is interrupted",
} as const;

const FreshnessDetails = ({ freshness, shipSeconds }: { freshness: Freshness; shipSeconds: number }) => {
  switch (freshness.kind) {
    case "upToDate":
      return (
        <>
          <span>
            Checked <Since value={freshness.checkedAt} />
          </span>
          {freshness.lastCommitAt && (
            <span>
              Last commit archived <LocalTime value={freshness.lastCommitAt.toISOString()} />
            </span>
          )}
        </>
      );
    case "pending":
      return (
        <>
          <span>
            {freshness.since ? (
              <>
                Commits after <LocalTime value={freshness.since.toISOString()} /> not archived yet
              </>
            ) : (
              "Commits not archived yet"
            )}
          </span>
          <span>Next ship within {shipSeconds} s</span>
        </>
      );
    case "unknown":
      return freshness.reason === "stale" && freshness.since ? (
        <span>
          Source not checked since <LocalTime value={freshness.since.toISOString()} />
        </span>
      ) : (
        <span>{freshness.reason === "stale" ? "Source not checked yet" : UNKNOWN_REASONS[freshness.reason]}</span>
      );
    case "legacy":
      return (
        <span>
          {freshness.lastShippedAt ? (
            <>
              Last WAL shipped <Since value={freshness.lastShippedAt} />
            </>
          ) : (
            "No WAL shipped yet"
          )}
        </span>
      );
    case "off":
      return <span>Point-in-time recovery is off for this source</span>;
  }
};

const Headroom = ({ status, outdated }: { status: PitrStatus; outdated: boolean }) => {
  const slot = status.health?.slot;
  if (!status.health || !slot) return null;
  const keepLimit = slotKeepLimit(slot);
  const ratio = headroomRatio(status.health) ?? 0;
  const atRisk = keepLimit === null || slot.walStatus === "unreserved" || slot.walStatus === "lost";
  return (
    <Metric
      title="Source headroom"
      icon={<HardDrive className={metricIcon} />}
      info={<InfoTooltip content="WAL the source can still write before PostgreSQL drops the replication slot. Portabase alerts below 20 %." />}
      value={keepLimit === null ? "No limit" : formatBytes(Math.min(Math.max(0, slot.safeWalSize ?? 0), keepLimit))}
      valueClassName={outdated ? "text-muted-foreground" : atRisk ? "text-red-500" : ratio < LOW_HEADROOM ? "text-yellow-500" : undefined}
    >
      {keepLimit === null ? (
        <>
          <span>max_slot_wal_keep_size is not set: the slot can fill the source disk.</span>
          <code className="bg-muted rounded px-1 py-0.5 font-mono break-all">{SLOT_LIMIT_COMMAND}</code>
        </>
      ) : (
        <span>
          of {formatBytes(keepLimit)} limit · slot {slot.walStatus ?? "unknown"}
        </span>
      )}
      {status.sourceAlertAt && (
        <span>
          Alert sent <Since value={status.sourceAlertAt} />
        </span>
      )}
      {outdated && (
        <span>
          As of <LocalTime value={status.health.checkedAt} />
        </span>
      )}
    </Metric>
  );
};

const StorageDetails = ({ channels }: { channels: PitrStatus["channels"] }) => (
  <ul className="flex flex-col gap-1">
    {channels.map((channel) => (
      <li key={channel.id}>
        {channelName(channel)}: {channel.restorableUntil ? <>until {formatLocalizedDate(channel.restorableUntil, { seconds: true })}</> : "nothing yet"} ·{" "}
        {formatBytes(channel.walBytes)}
      </li>
    ))}
  </ul>
);

export const PitrCard = ({
  databaseId,
  status,
  canRestore,
  pitrEnabled,
}: {
  databaseId: string;
  status: PitrStatus;
  canRestore: boolean;
  pitrEnabled: boolean;
}) => {
  const freshness = pitrFreshness({
    pitrEnabled,
    state: status.state,
    health: status.health,
    lastShippedAt: status.lastShippedAt ? new Date(status.lastShippedAt) : null,
    lastCommitAt: status.lastCommitAt ? new Date(status.lastCommitAt) : null,
    shipSeconds: status.shipSeconds,
    now: new Date(),
  });
  const stretches = sourceStretches(status.channels);
  const restorableUntil = sourceRestorableUntil(status.channels);
  const windowStart = stretches[0]?.from;
  const windowSpan = windowStart && restorableUntil ? new Date(restorableUntil).getTime() - new Date(windowStart).getTime() : null;
  const gaps = Math.max(stretches.length - 1, 0);
  const badge = pitrEnabled || status.state === "off" || status.state === "stopped" ? status.state : "stopping";
  const walGrowthWarning = growthWarning(status.baseScheduled, status.retentionSet);

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>Point-in-time recovery</CardTitle>
          <span className="flex items-center gap-2">
            <StatusBadge status={badge} />
            <InfoTooltip content="WAL is archived continuously to your storages. It does not appear in the backups table: the window below shows what it lets you restore." />
          </span>
        </div>
        {canRestore && <PitrRestoreDialog databaseId={databaseId} channels={status.channels} />}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
          <Metric
            title="Data at risk"
            icon={<ShieldCheck className={metricIcon} />}
            info={<InfoTooltip content="Whether every commit on the source is already archived, as checked by the agent at each ship." />}
            value={<span suppressHydrationWarning>{FRESHNESS_VALUES[freshness.kind]}</span>}
            valueClassName={freshness.kind === "upToDate" ? "text-green-500" : freshness.kind === "unknown" ? "text-yellow-500" : undefined}
          >
            <FreshnessDetails freshness={freshness} shipSeconds={status.shipSeconds} />
          </Metric>
          <Metric
            title="Restore window"
            icon={<History className={metricIcon} />}
            info={status.channels.length > 0 ? <InfoTooltip content={<StorageDetails channels={status.channels} />} /> : undefined}
            value={windowSpan === null ? "None" : windowSpan === 0 ? "Single point" : formatDuration(windowSpan)}
          >
            {restorableUntil && windowStart ? (
              <>
                <PitrWindowBar stretches={stretches} />
                <span>
                  Restorable until <LocalTime value={restorableUntil} />
                </span>
                <span>
                  From <LocalTime value={windowStart} /> · {gaps === 0 ? "no gap" : `${gaps} ${gaps === 1 ? "gap" : "gaps"}`}
                </span>
              </>
            ) : (
              <span>{status.channels.length === 0 ? "No storage holds WAL yet." : "Nothing restorable yet"}</span>
            )}
          </Metric>
          <Metric
            title="WAL archived"
            icon={<Archive className={metricIcon} />}
            info={<InfoTooltip content="Size of one copy of the archived WAL. Each storage holds its own copy." />}
            value={formatBytes(status.walBytes)}
          >
            <span>≈ {formatBytes(status.walBytesLastDay)} / day</span>
            <span>{formatBytes(status.replayBytes)} to replay from the last base</span>
            {walGrowthWarning && <span className="text-yellow-600">{walGrowthWarning}</span>}
          </Metric>
          {freshness.kind !== "off" && <Headroom status={status} outdated={freshness.kind === "unknown"} />}
        </div>
        {status.lastError && (
          <p className="text-destructive text-xs">
            Last error{status.lastErrorAt ? <> (<LocalTime value={status.lastErrorAt} />)</> : null}: {status.lastError}
          </p>
        )}
      </CardContent>
    </Card>
  );
};
