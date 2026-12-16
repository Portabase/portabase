"use client";

import type {AppColumnDef as ColumnDef} from "@/components/common/table-features";
import {Badge} from "@/components/ui/badge";
import {Tooltip, TooltipContent, TooltipProvider, TooltipTrigger} from "@/components/ui/tooltip";
import {humanReadableDate} from "@/utils/date-formatting";
import {AUDIT_CATALOG, auditCategory} from "@/features/audit/catalog";
import type {AuditEventRow} from "@/features/audit/actions/audit-list.action";
import type {AuditScope} from "@/features/audit/actions/audit-list.schema";
import {AuditLogModal} from "@/features/audit/components/audit-log-modal";
import {OUTCOME_CLASS, SEVERITY_CLASS} from "@/features/audit/components/audit-format";
import {CATEGORY_LABELS, SOURCE_LABELS} from "@/features/audit/filters-config";

export const AuditCodeBadge = ({code}: {code: number}) => {
    const entry = AUDIT_CATALOG[code];
    return (
        <TooltipProvider delayDuration={150}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Badge variant="outline" className="cursor-help font-mono">{code}</Badge>
                </TooltipTrigger>
                <TooltipContent className="flex flex-col gap-0.5">
                    <span className="font-medium">{entry?.title ?? "Unknown event"}</span>
                    <span className="font-mono text-xs opacity-80">{entry?.key ?? "unknown"}</span>
                    <span className="text-xs opacity-80">{CATEGORY_LABELS[auditCategory(code)]}</span>
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    );
};

export function auditLogColumns(scope: AuditScope): ColumnDef<AuditEventRow>[] {
    return [
        {
            accessorKey: "occurredAt",
            header: "Time",
            cell: ({row}) => <div className="whitespace-nowrap">{humanReadableDate(row.original.occurredAt)}</div>,
        },
        {
            accessorKey: "code",
            header: "Event",
            cell: ({row}) => <AuditCodeBadge code={row.original.code}/>,
        },
        {
            accessorKey: "severity",
            header: "Severity",
            cell: ({row}) => <Badge variant="outline" className={`capitalize ${SEVERITY_CLASS[row.original.severity] ?? ""}`}>{row.original.severity}</Badge>,
        },
        {
            accessorKey: "outcome",
            header: "Outcome",
            cell: ({row}) => <Badge variant="outline" className={`capitalize ${OUTCOME_CLASS[row.original.outcome] ?? ""}`}>{row.original.outcome}</Badge>,
        },
        {
            id: "summary",
            header: "Summary",
            cell: ({row}) => <AuditLogModal event={row.original} scope={scope} trigger="summary"/>,
        },
        ...(scope.kind === "instance" ? [{
            accessorKey: "organizationName",
            header: "Organization",
            cell: ({row}) => row.original.organizationName ?? <span className="text-muted-foreground">Instance</span>,
        } satisfies ColumnDef<AuditEventRow>] : []),
        {
            accessorKey: "source",
            header: "Source",
            cell: ({row}) => <Badge variant="secondary">{SOURCE_LABELS[row.original.source] ?? row.original.source}</Badge>,
        },
        {
            id: "details",
            header: "",
            cell: ({row}) => <AuditLogModal event={row.original} scope={scope}/>,
        },
    ];
}
