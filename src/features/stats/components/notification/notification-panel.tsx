"use client";

import type { AppColumnDef as ColumnDef } from "@/components/common/table-features";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/common/data-table";
import Link from "next/link";
import { timeAgo } from "@/utils/date-formatting";
import type { NotificationLogWithRelations } from "@/db/services/notification-log";
import { Check, SquareArrowOutUpRight } from "lucide-react";
import { InfoTooltip } from "@/features/stats/components/info-tooltip";
import { NotificationPanelInfo } from "./notification-panel.info";
import { getChannelIcon } from "@/features/channel/components/channels-helpers";
import { NotificationLogModal } from "@/features/notifications/components/notification-log-modal";

type Props = {
  alerts: NotificationLogWithRelations[];
};

const columns: ColumnDef<NotificationLogWithRelations>[] = [
  {
    accessorKey: "channel",
    header: "Channel",
    cell: ({ row }) => {
      const channel = row.original.channel;
      return (
        <div className="flex items-center gap-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary border border-border shrink-0">
            {getChannelIcon(channel?.provider ?? "", "h-6 w-6")}
          </div>
        </div>
      );
    },
  },
  {
    accessorKey: "policy",
    header: "Event",
    cell: ({ row }) => {
      const event = row.original.policy?.event;
      return (
        <Badge variant="default" className="text-xs rounded-lg">
          {event}
        </Badge>
      );
    },
  },
  {
    accessorKey: "sentAt",
    header: "When",
    cell: ({ row }) => (
      <span className="text-xs text-muted-foreground whitespace-nowrap">
        {timeAgo(row.original.sentAt)}
      </span>
    ),
  },
  {
    id: "details",
    header: "",
    cell: ({ row }) => <NotificationLogModal notificationLog={row.original} />,
  },
];

export function NotificationPanel({ alerts }: Props) {
  return (
    <Card className="w-full h-full">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div className="flex items-center gap-1.5">
          <CardTitle className="text-sm font-medium">
            Last critical alerts in 24h
          </CardTitle>
          <InfoTooltip content={<NotificationPanelInfo />} />
        </div>
        <Button variant="ghost" size="sm" className="text-xs h-7 px-2" asChild>
          <Link href="/dashboard/admin/audit?category%5Bis%5D=channels&code%5Bis%5D=8501&code%5Bis%5D=8502">
            Show more
            <SquareArrowOutUpRight className="inline-block ml-1" size={12} />
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="p-0 overflow-hidden rounded-b-lg [&_.rounded-md.border]:border-0 [&_.rounded-md.border]:rounded-none">
        {alerts.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 text-muted-foreground">
            <Check className="mb-2 text-green-500 size-18" />
            <p className="text-sm text-muted-foreground text-center py-4">
              No critical alerts in the last 24 hours
            </p>
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={alerts}
            enableSelect={false}
            enablePagination={false}
          />
        )}
      </CardContent>
    </Card>
  );
}
