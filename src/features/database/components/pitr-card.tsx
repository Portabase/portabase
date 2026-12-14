"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PitrRestoreDialog } from "@/features/database/components/pitr-restore-dialog";
import type { PitrStatus } from "@/features/database/services/log-archive.service";
import { formatLocalizedDate, timeAgo } from "@/utils/date-formatting";

const STATE_STYLES: Record<PitrStatus["state"], string> = {
  starting: "",
  streaming: "border-green-600/50 bg-green-400/10 text-green-600",
  stalled: "border-yellow-600/50 bg-yellow-400/20 text-yellow-700",
  broken: "border-red-600/50 bg-red-400/10 text-red-600",
  stopped: "",
  off: "",
};

const LocalTime = ({ value }: { value: string }) => (
  <time dateTime={value} title={`UTC ${value}`} suppressHydrationWarning>
    {formatLocalizedDate(value)}
  </time>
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
}) => (
  <Card className="mb-6">
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <CardTitle>Point-in-time recovery</CardTitle>
        <Badge variant="outline" className={pitrEnabled ? STATE_STYLES[status.state] : ""}>
          {pitrEnabled || status.state === "off" || status.state === "stopped" ? status.state : "stopping"}
        </Badge>
        {pitrEnabled && (status.state === "stalled" || status.state === "broken") && status.lastErrorAt && (
          <span className="text-xs text-muted-foreground" suppressHydrationWarning>
            since {timeAgo(status.lastErrorAt)}
          </span>
        )}
        {status.lastShippedAt ? (
          <span className="text-xs text-muted-foreground" suppressHydrationWarning>
            last WAL shipped {timeAgo(status.lastShippedAt)}
          </span>
        ) : (
          pitrEnabled && status.state === "streaming" && <span className="text-xs text-muted-foreground">no WAL shipped yet</span>
        )}
      </div>
      {canRestore && <PitrRestoreDialog databaseId={databaseId} channels={status.channels} />}
    </CardHeader>
    <CardContent className="flex flex-col gap-3 text-sm">
      {status.channels.length === 0 && <p className="text-muted-foreground">No storage holds WAL yet.</p>}
      {status.channels.map((channel) => (
        <div key={channel.id} className="flex flex-col gap-1">
          <div className="font-medium">
            {channel.name}
            {": "}
            {channel.restorableUntil ? (
              <>
                Restorable until <LocalTime value={channel.restorableUntil} />
              </>
            ) : (
              <span className="text-muted-foreground">Nothing restorable yet</span>
            )}
          </div>
          <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            {channel.stretches.map((stretch, index) => (
              <li key={`${stretch.from}-${stretch.to}`}>
                <LocalTime value={stretch.from} /> to <LocalTime value={stretch.to} />
                {index > 0 && " (gap before)"}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {status.lastError && (
        <p className="text-xs text-destructive">
          Last error{status.lastErrorAt ? <> (<LocalTime value={status.lastErrorAt} />)</> : null}: {status.lastError}
        </p>
      )}
    </CardContent>
  </Card>
);
