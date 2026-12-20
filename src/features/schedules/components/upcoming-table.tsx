"use client";

import {useMemo} from "react";
import Link from "next/link";
import type {AppColumnDef as ColumnDef} from "@/components/common/table-features";
import type {GenericFilterConfig} from "@/components/common/filters/types";
import {DataTable} from "@/components/common/data-table";
import {Badge} from "@/components/ui/badge";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {StatusBadge, type statusBadgeProps} from "@/components/common/status-badge";
import {describeCron} from "@/features/database/utils/cron-schedule";
import {formatDuration} from "@/utils/text";
import {cn} from "@/lib/utils";
import {InfoTooltip} from "@/features/stats/components/info-tooltip";
import {timeAgo} from "@/utils/date-formatting";
import {RunTime} from "@/features/schedules/components/run-time";
import {ScheduleStateBadge, STATE_LABELS} from "@/features/schedules/components/schedule-state-badge";
import {ScheduleRowActions} from "@/features/schedules/components/schedule-row-actions";
import type {ScheduleViewer, UpcomingBackupRow} from "@/features/schedules/types";

export const ScheduleText = ({cron}: {cron: string | null}) => {
    if (!cron) return <span>—</span>;
    const description = describeCron(cron);
    return description === `Custom schedule (${cron})`
        ? <code className="font-mono text-xs whitespace-nowrap">{cron}</code>
        : <span>{description}</span>;
};

export const databaseHref = (row: Pick<UpcomingBackupRow, "projectId" | "databaseId">) =>
    `/dashboard/projects/${row.projectId}/database/${row.databaseId}`;

export const DatabaseCell = ({row, viewer, detail}: {row: Pick<UpcomingBackupRow, "projectId" | "databaseId" | "databaseName" | "projectName" | "organizationId">; viewer: ScheduleViewer; detail?: string}) => (
    <div className="flex min-w-40 flex-col whitespace-normal">
        {row.organizationId === viewer.activeOrganizationId
            ? <Link href={databaseHref(row)} className="font-medium hover:underline">{row.databaseName}</Link>
            : <span className="font-medium">{row.databaseName}</span>}
        <span className="text-muted-foreground text-xs">{detail ? `${row.projectName} · ${detail}` : row.projectName}</span>
    </div>
);

export const AgentCell = ({row}: {row: Pick<UpcomingBackupRow, "agentName" | "agentOnline" | "agentTimezone" | "timezoneHint">}) => (
    <div className="flex flex-col whitespace-nowrap">
        <span className="flex items-center gap-1.5">
            {!row.agentOnline && (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <span role="img" aria-label="Agent offline" className="size-2 shrink-0 rounded-full bg-amber-500"/>
                    </TooltipTrigger>
                    <TooltipContent>Agent offline: backups run only while the agent is connected</TooltipContent>
                </Tooltip>
            )}
            {row.agentName}
        </span>
        <span className={cn("text-xs", row.timezoneHint ? "text-amber-600" : "text-muted-foreground")}>
            {row.agentTimezone ?? "UTC (timezone unknown)"}
        </span>
    </div>
);

export const NextRunHeader = () => (
    <span className="flex items-center gap-1.5">
        Next run
        <InfoTooltip content={<p className="text-xs">Shown in your timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Hover a time to see it in the agent&apos;s timezone.</p>}/>
    </span>
);

const uniqueOptions = (rows: UpcomingBackupRow[], read: (row: UpcomingBackupRow) => string) =>
    [...new Set(rows.map(read))].sort().map((value) => ({value}));

function upcomingFilters(rows: UpcomingBackupRow[], viewer: ScheduleViewer): GenericFilterConfig[] {
    return [
        {type: "state", label: "State", options: [...new Set(rows.map((row) => row.state))].map((state) => ({value: state, label: STATE_LABELS[state]}))},
        {type: "agentOnline", label: "Agent status", options: [{value: "true", label: "Online"}, {value: "false", label: "Offline"}]},
        {type: "agentName", label: "Agent", options: uniqueOptions(rows, (row) => row.agentName)},
        {type: "projectName", label: "Project", options: uniqueOptions(rows, (row) => row.projectName)},
        ...(viewer.showOrganization ? [{type: "organizationName", label: "Organization", options: uniqueOptions(rows, (row) => row.organizationName)}] : []),
    ];
}

function upcomingColumns(viewer: ScheduleViewer): ColumnDef<UpcomingBackupRow>[] {
    return [
        {
            accessorKey: "nextRunAt",
            header: () => <NextRunHeader/>,
            cell: ({row}) => row.original.state === "active"
                ? (
                    <div className="flex items-center gap-2">
                        <RunTime row={row.original}/>
                        {row.original.nextRunIsFull && <Badge variant="outline">Full</Badge>}
                    </div>
                )
                : <ScheduleStateBadge state={row.original.state}/>,
        },
        {
            accessorKey: "databaseName",
            header: "Database",
            cell: ({row}) => <DatabaseCell row={row.original} viewer={viewer} detail={row.original.dbms}/>,
        },
        ...(viewer.showOrganization
            ? [{accessorKey: "organizationName", header: "Organization"} satisfies ColumnDef<UpcomingBackupRow>]
            : []),
        {
            accessorKey: "agentName",
            header: "Agent",
            cell: ({row}) => <AgentCell row={row.original}/>,
        },
        {
            accessorKey: "cron",
            header: "Schedule",
            cell: ({row}) => (
                <div className="flex min-w-32 flex-col whitespace-normal">
                    <ScheduleText cron={row.original.cron}/>
                    {row.original.inherited && <span className="text-muted-foreground text-xs">Inherited from project</span>}
                </div>
            ),
        },
        {
            id: "lastBackup",
            header: "Last backup",
            cell: ({row}) => {
                const lastBackup = row.original.lastBackup;
                if (!lastBackup) return <span className="text-muted-foreground">Never</span>;
                return (
                    <div className="flex items-center gap-2 whitespace-nowrap">
                        <StatusBadge status={lastBackup.status as statusBadgeProps["status"]}/>
                        <div className="flex flex-col text-xs">
                            <span>{timeAgo(lastBackup.createdAt)}</span>
                            {lastBackup.durationMs !== null && <span className="text-muted-foreground">{formatDuration(lastBackup.durationMs)}</span>}
                        </div>
                    </div>
                );
            },
        },
        {
            id: "actions",
            header: "",
            cell: ({row}) =>
                row.original.organizationId === viewer.activeOrganizationId && viewer.canManageActiveOrganization
                    ? <ScheduleRowActions row={row.original}/>
                    : null,
        },
    ];
}

export function useStableViewer({activeOrganizationId, canManageActiveOrganization, showOrganization}: ScheduleViewer): ScheduleViewer {
    return useMemo(
        () => ({activeOrganizationId, canManageActiveOrganization, showOrganization}),
        [activeOrganizationId, canManageActiveOrganization, showOrganization],
    );
}

export const UpcomingTable = ({rows, viewer}: {rows: UpcomingBackupRow[]; viewer: ScheduleViewer}) => {
    const columns = useMemo(() => upcomingColumns(viewer), [viewer]);
    const filtersConfig = useMemo(() => upcomingFilters(rows, viewer), [rows, viewer]);
    return (
        <DataTable
            columns={columns}
            data={rows}
            enableSelect={false}
            enablePagination
            filtersConfig={filtersConfig}
            searchKeys={["databaseName", "projectName", "organizationName", "agentName"]}
            searchPlaceholder={viewer.showOrganization ? "Search database, project, organization or agent" : "Search database, project or agent"}
        />
    );
};
