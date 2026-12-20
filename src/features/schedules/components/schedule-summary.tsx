import {Card} from "@/components/ui/card";
import {cn} from "@/lib/utils";
import {InfoTooltip} from "@/features/stats/components/info-tooltip";
import type {UpcomingBackupRow} from "@/features/schedules/types";

const DAY_MS = 86_400_000;

export type RowFilters = [type: string, value: string][];

const ATTENTION_REASONS: {label: string; matches: (row: UpcomingBackupRow) => boolean; filters: RowFilters}[] = [
    {label: "agent offline", matches: (row) => row.state === "active" && !row.agentOnline, filters: [["state", "active"], ["agentOnline", "false"]]},
    {label: "method conflict", matches: (row) => row.state === "method_conflict", filters: [["state", "method_conflict"]]},
    {label: "agent too old", matches: (row) => row.state === "agent_too_old", filters: [["state", "agent_too_old"]]},
];

export const ScheduleSummary = ({rows, onShowRows}: {rows: UpcomingBackupRow[]; onShowRows: (filters: RowFilters) => void}) => {
    const now = Date.now();
    const active = rows.filter((row) => row.state === "active");
    const reasons = ATTENTION_REASONS
        .map((reason) => ({...reason, count: rows.filter(reason.matches).length}))
        .filter((reason) => reason.count > 0);
    const attention = reasons.reduce((sum, reason) => sum + reason.count, 0);
    const tiles = [
        {label: "Scheduled", value: active.length},
        {label: "Next 24 h", value: active.filter((row) => row.nextRunAt && new Date(row.nextRunAt).getTime() - now <= DAY_MS).length},
        {label: "Paused", value: rows.filter((row) => row.state === "paused").length},
    ];
    return (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {tiles.map((tile) => (
                <Card key={tile.label} className="gap-1 px-4 py-3">
                    <span className="text-muted-foreground text-xs">{tile.label}</span>
                    <span className="text-2xl font-semibold">{tile.value}</span>
                </Card>
            ))}
            <Card className="gap-1 px-4 py-3">
                <span className="text-muted-foreground flex items-center gap-1 text-xs">
                    Needs attention
                    <InfoTooltip content={<p className="text-xs">Backups that will not run as scheduled: the agent is offline, the backup method conflicts with the agent&apos;s configuration, or the agent is too old for the method. Paused schedules are counted apart. Click a reason to list its rows.</p>}/>
                </span>
                <span className={cn("text-2xl font-semibold", attention > 0 && "text-amber-600")}>{attention}</span>
                {reasons.map((reason) => (
                    <button
                        key={reason.label}
                        type="button"
                        className="text-muted-foreground hover:text-foreground w-fit text-left text-xs underline decoration-dotted underline-offset-2"
                        onClick={() => onShowRows(reason.filters)}
                    >
                        {reason.count} · {reason.label}
                    </button>
                ))}
            </Card>
        </div>
    );
};
