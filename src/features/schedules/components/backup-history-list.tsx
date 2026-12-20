"use client";

import {useMemo, useState} from "react";
import type {AppColumnDef as ColumnDef} from "@/components/common/table-features";
import type {GenericFilterConfig} from "@/components/common/filters/types";
import {DataTable} from "@/components/common/data-table";
import {FiltersWrapper} from "@/components/common/filters/filters-wrapper";
import {DateRangeFilter, type DateRange} from "@/components/common/filters/date-range-filter";
import {jobStatusFilter} from "@/components/common/filters/presets";
import {StatusBadge, type statusBadgeProps} from "@/components/common/status-badge";
import {Badge} from "@/components/ui/badge";
import {useListFilters} from "@/hooks/use-list-filters";
import {useServerDataTable} from "@/hooks/use-server-data-table";
import {humanReadableDate, localDayStart} from "@/utils/date-formatting";
import {formatBytes, formatDuration} from "@/utils/text";
import {LogsModalTrigger} from "@/features/logs/components/logs-modal-trigger";
import {isRunning, pollInterval} from "@/features/database/utils/poll-interval";
import {fetchBackupHistoryAction, type BackupHistoryRow, type JobKind} from "@/features/schedules/actions/backup-history.action";
import type {FetchBackupHistorySchema, ScheduleScope} from "@/features/schedules/actions/schedules.schema";
import {DatabaseCell} from "@/features/schedules/components/upcoming-table";
import type {ScheduleViewer} from "@/features/schedules/types";

const KIND_LABELS: Record<JobKind, string> = {backup: "Backup", restore: "Restore"};

const HISTORY_FILTERS: GenericFilterConfig[] = [
    {type: "kind", label: "Type", options: [{value: "backup", label: "Backup"}, {value: "restore", label: "Restore"}]},
    jobStatusFilter,
];

const JobKindBadge = ({kind}: {kind: JobKind}) => (
    <Badge variant="outline" className={kind === "restore" ? "border-sky-600/50 bg-sky-400/10 text-sky-700" : undefined}>{KIND_LABELS[kind]}</Badge>
);

const JobLogsButton = ({row, viewer}: {row: Pick<BackupHistoryRow, "id" | "kind" | "hasLogs" | "organizationId">; viewer: ScheduleViewer}) =>
    row.organizationId === viewer.activeOrganizationId
        ? <LogsModalTrigger hasLogs={row.hasLogs} {...(row.kind === "backup" ? {backupId: row.id} : {restorationId: row.id})}/>
        : null;

export function historyColumns(viewer: ScheduleViewer, showOrganization = viewer.showOrganization): ColumnDef<BackupHistoryRow>[] {
    return [
        {
            accessorKey: "createdAt",
            header: "Time",
            cell: ({row}) => <span className="whitespace-nowrap">{humanReadableDate(row.original.createdAt)}</span>,
        },
        {
            accessorKey: "kind",
            header: "Type",
            cell: ({row}) => <JobKindBadge kind={row.original.kind}/>,
        },
        {
            accessorKey: "databaseName",
            header: "Database",
            cell: ({row}) => <DatabaseCell row={row.original} viewer={viewer}/>,
        },
        ...(showOrganization
            ? [{accessorKey: "organizationName", header: "Organization"} satisfies ColumnDef<BackupHistoryRow>]
            : []),
        {accessorKey: "agentName", header: "Agent"},
        {
            accessorKey: "status",
            header: "Status",
            cell: ({row}) => <StatusBadge status={row.original.status as statusBadgeProps["status"]}/>,
        },
        {
            accessorKey: "durationMs",
            header: "Duration",
            cell: ({row}) => (row.original.durationMs === null ? "—" : formatDuration(row.original.durationMs)),
        },
        {
            accessorKey: "fileSize",
            header: "Size",
            cell: ({row}) => (row.original.fileSize === null ? "—" : formatBytes(row.original.fileSize)),
        },
        {
            id: "logs",
            header: "",
            cell: ({row}) => <div className="flex justify-end"><JobLogsButton row={row.original} viewer={viewer}/></div>,
        },
    ];
}

export const BackupHistoryList = ({scope, viewer}: {scope: ScheduleScope; viewer: ScheduleViewer}) => {
    const {filtersProps, params} = useListFilters({filtersConfig: HISTORY_FILTERS, searchKeys: ["databaseName", "projectName"], searchPlaceholder: "Search database or project"});
    const [range, setRange] = useState<DateRange>({});
    const extraParams = useMemo(() => ({
        ...params,
        ...(range.from ? {from: localDayStart(range.from).toISOString()} : {}),
        ...(range.to ? {to: localDayStart(range.to, 1).toISOString()} : {}),
        scope,
    }), [params, range, scope]);
    const columns = useMemo(() => historyColumns(viewer), [viewer]);
    const {data, tableProps, isFetching, isLoading} = useServerDataTable<BackupHistoryRow, FetchBackupHistorySchema>({
        fetchAction: fetchBackupHistoryAction,
        queryKey: ["backup-history"],
        extraParams: extraParams as Partial<FetchBackupHistorySchema>,
        initialPageSize: 20,
        refetchInterval: (page) => pollInterval((page?.data ?? []).some((row) => isRunning(row.status))),
    });

    return (
        <div className="flex flex-col gap-4 pt-4">
            <FiltersWrapper {...filtersProps}>
                <DateRangeFilter value={range} onChange={setRange}/>
            </FiltersWrapper>
            <DataTable
                enableSelect={false}
                columns={columns}
                data={data}
                enablePagination
                isFetching={isFetching || isLoading}
                isFiltered={filtersProps.filters.length > 0 || Boolean(filtersProps.search || range.from || range.to)}
                {...tableProps}
            />
        </div>
    );
};
