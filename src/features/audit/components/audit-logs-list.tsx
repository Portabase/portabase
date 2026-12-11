"use client";

import {useMemo, useState} from "react";
import {DataTable} from "@/components/common/data-table";
import {FiltersWrapper} from "@/components/common/filters/filters-wrapper";
import {DateRangeFilter, type DateRange} from "@/components/common/filters/date-range-filter";
import type {GenericFilterConfig} from "@/components/common/filters/types";
import {useListFilters} from "@/hooks/use-list-filters";
import {useServerDataTable} from "@/hooks/use-server-data-table";
import {fetchAuditEventsAction, type AuditEventRow} from "@/features/audit/actions/audit-list.action";
import type {AuditScope, FetchAuditEventsSchema} from "@/features/audit/actions/audit-list.schema";
import {auditLogColumns} from "@/features/audit/components/audit-log-columns";
import {exportUrl} from "@/features/audit/components/audit-format";
import {withAuditFilterIcons} from "@/features/audit/components/audit-filter-icons";
import {localDayStart} from "@/utils/date-formatting";
import {AuditExportButton} from "@/features/audit/components/audit-export-button";

type AuditLogsListProps = {
    scope: AuditScope;
    filtersConfig: GenericFilterConfig[];
};

export const AuditLogsList = ({scope, filtersConfig}: AuditLogsListProps) => {
    const configWithIcons = useMemo(() => withAuditFilterIcons(filtersConfig), [filtersConfig]);
    const {filtersProps, params} = useListFilters({filtersConfig: configWithIcons, searchKeys: ["actorLabel", "targetLabel"], searchPlaceholder: "Search actor or target"});
    const [range, setRange] = useState<DateRange>({});
    const period = useMemo(() => ({
        ...(range.from ? {from: localDayStart(range.from).toISOString()} : {}),
        ...(range.to ? {to: localDayStart(range.to, 1).toISOString()} : {}),
    }), [range]);
    const extraParams = useMemo(() => ({...params, ...period, scope}), [params, period, scope]);
    const columns = useMemo(() => auditLogColumns(scope), [scope]);

    const {data, tableProps, isFetching, isLoading} = useServerDataTable<AuditEventRow, FetchAuditEventsSchema>({
        fetchAction: fetchAuditEventsAction,
        queryKey: ["audit-events"],
        extraParams: extraParams as Partial<FetchAuditEventsSchema>,
        initialPageSize: 20,
    });

    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-start gap-2">
                <div className="flex-1">
                    <FiltersWrapper {...filtersProps}>
                        <DateRangeFilter value={range} onChange={setRange}/>
                    </FiltersWrapper>
                </div>
                <AuditExportButton urlFor={(format) => exportUrl(format, scope, {...params, ...period})} total={tableProps.rowCount ?? 0}/>
            </div>
            <DataTable
                enableSelect={false}
                columns={columns}
                data={data}
                enablePagination
                isFetching={isFetching || isLoading}
                isFiltered={filtersProps.filters.length > 0 || Boolean(range.from || range.to)}
                {...tableProps}
            />
        </div>
    );
};
