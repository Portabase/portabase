"use client";

import {useMemo, useState} from "react";
import Link from "next/link";
import {useQuery} from "@tanstack/react-query";
import {CalendarClock, CircleCheck, SquareArrowOutUpRight} from "lucide-react";
import type {AppColumnDef as ColumnDef} from "@/components/common/table-features";
import {DataTable} from "@/components/common/data-table";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Button} from "@/components/ui/button";
import {Badge} from "@/components/ui/badge";
import {Tabs, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {InfoTooltip} from "@/features/stats/components/info-tooltip";
import {LogsModalProvider} from "@/features/logs/components/logs-modal-context";
import {LogsModal} from "@/features/logs/components/logs-modal";
import {fetchBackupHistoryAction} from "@/features/schedules/actions/backup-history.action";
import type {ScheduleScope} from "@/features/schedules/actions/schedules.schema";
import {historyColumns} from "@/features/schedules/components/backup-history-list";
import {RunTime} from "@/features/schedules/components/run-time";
import {AgentCell, DatabaseCell, NextRunHeader, ScheduleText, useStableViewer} from "@/features/schedules/components/upcoming-table";
import type {ScheduleViewer, UpcomingBackupRow} from "@/features/schedules/types";

type CardView = "upcoming" | "recent";

type UpcomingBackupsCardProps = {
    rows: UpcomingBackupRow[];
    scheduledCount: number;
    viewer: ScheduleViewer;
    href: string;
    historyScope: ScheduleScope;
};

const RECENT_LIMIT = 8;

function upcomingColumns(viewer: ScheduleViewer, showOrganization: boolean): ColumnDef<UpcomingBackupRow>[] {
    return [
        {
            accessorKey: "nextRunAt",
            header: () => <NextRunHeader/>,
            cell: ({row}) => (
                <div className="flex items-center gap-2">
                    <RunTime row={row.original}/>
                    {row.original.nextRunIsFull && <Badge variant="outline">Full</Badge>}
                </div>
            ),
        },
        {
            accessorKey: "databaseName",
            header: "Database",
            cell: ({row}) => <DatabaseCell row={row.original} viewer={viewer}/>,
        },
        ...(showOrganization ? [{accessorKey: "organizationName", header: "Organization"} satisfies ColumnDef<UpcomingBackupRow>] : []),
        {
            accessorKey: "agentName",
            header: "Agent",
            cell: ({row}) => <AgentCell row={row.original}/>,
        },
        {
            accessorKey: "cron",
            header: "Schedule",
            cell: ({row}) => <ScheduleText cron={row.original.cron}/>,
        },
    ];
}

const EmptyState = ({icon, title, hint}: {icon: React.ReactNode; title: string; hint: string}) => (
    <div className="text-muted-foreground flex h-40 flex-col items-center justify-center gap-2 text-center">
        {icon}
        <p className="text-sm">{title}</p>
        <p className="text-xs">{hint}</p>
    </div>
);

export const UpcomingBackupsCard = ({rows, scheduledCount, viewer: viewerProp, href, historyScope}: UpcomingBackupsCardProps) => {
    const viewer = useStableViewer(viewerProp);
    const [view, setView] = useState<CardView>("upcoming");
    const [failedOnly, setFailedOnly] = useState(false);
    const recent = useQuery({
        queryKey: ["recent-jobs", historyScope, failedOnly],
        queryFn: async () => {
            const result = await fetchBackupHistoryAction({scope: historyScope, page: 1, pageSize: RECENT_LIMIT, ...(failedOnly ? {status: ["failed" as const]} : {})});
            return result?.data?.data ?? [];
        },
        enabled: view === "recent",
        refetchInterval: 10_000,
    });
    const recentRows = recent.data ?? [];

    const upcomingOrganizations = new Set(rows.map((row) => row.organizationId)).size > 1;
    const recentOrganizations = new Set(recentRows.map((row) => row.organizationId)).size > 1;
    const upcomingTableColumns = useMemo(() => upcomingColumns(viewer, upcomingOrganizations), [viewer, upcomingOrganizations]);
    const recentTableColumns = useMemo(() => historyColumns(viewer, recentOrganizations), [viewer, recentOrganizations]);
    const viewAllHref = view === "upcoming" ? href : `${href}?tab=history${failedOnly ? "&status%5Bis%5D=failed" : ""}`;

    return (
        <LogsModalProvider>
            <Card className="h-full w-full">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                    <div className="flex flex-col">
                        <div className="flex items-center gap-1.5">
                            <CardTitle className="text-sm font-medium">{view === "upcoming" ? "Upcoming backups" : "Recent jobs"}</CardTitle>
                            <InfoTooltip
                                content={
                                    <p className="text-xs">
                                        {view === "upcoming" ? "Next scheduled backups of the agents." : "Latest backups and restorations, newest first."}
                                    </p>
                                }
                            />
                        </div>
                        <span className="text-muted-foreground text-xs">
                            {view === "upcoming" ? `${scheduledCount} scheduled` : failedOnly ? "Failed only" : "All statuses"}
                        </span>
                    </div>
                    <div className="flex items-center gap-2">
                        {view === "recent" && (
                            <Tabs value={failedOnly ? "failed" : "all"} onValueChange={(value) => setFailedOnly(value === "failed")}>
                                <TabsList className="h-8">
                                    <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
                                    <TabsTrigger value="failed" className="text-xs">Failed</TabsTrigger>
                                </TabsList>
                            </Tabs>
                        )}
                        <Tabs value={view} onValueChange={(value) => setView(value as CardView)}>
                            <TabsList className="h-8">
                                <TabsTrigger value="upcoming" className="text-xs">Upcoming</TabsTrigger>
                                <TabsTrigger value="recent" className="text-xs">Recent</TabsTrigger>
                            </TabsList>
                        </Tabs>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" asChild>
                            <Link href={viewAllHref}>
                                View all
                                <SquareArrowOutUpRight className="ml-1 inline-block" size={12}/>
                            </Link>
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="overflow-hidden rounded-b-lg p-0 [&_div:has(>[data-slot=table-container])]:rounded-none [&_div:has(>[data-slot=table-container])]:border-0 [&_td:first-child]:pl-6 [&_td:last-child]:pr-6 [&_th:first-child]:pl-6 [&_th:last-child]:pr-6">
                    {view === "upcoming" ? (
                        rows.length === 0
                            ? <EmptyState icon={<CalendarClock className="size-8"/>} title="No scheduled backups" hint="Set a schedule on a database or a project."/>
                            : <DataTable columns={upcomingTableColumns} data={rows} enableSelect={false} enablePagination={false}/>
                    ) : recentRows.length === 0 && !recent.isLoading ? (
                        failedOnly
                            ? <EmptyState icon={<CircleCheck className="size-8 text-green-500"/>} title="No failed jobs" hint="Nothing failed recently."/>
                            : <EmptyState icon={<CalendarClock className="size-8"/>} title="No jobs yet" hint="Backups and restorations will appear here."/>
                    ) : (
                        <DataTable columns={recentTableColumns} data={recentRows} enableSelect={false} enablePagination={false} isFetching={recent.isLoading}/>
                    )}
                </CardContent>
            </Card>
            <LogsModal/>
        </LogsModalProvider>
    );
};
