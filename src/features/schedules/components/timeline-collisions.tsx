"use client";

import {useMemo} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {Check, MoveRight, X, ZoomIn} from "lucide-react";
import type {AppColumnDef as ColumnDef} from "@/components/common/table-features";
import {DataTable} from "@/components/common/data-table";
import {ButtonWithConfirm} from "@/components/common/button-with-confirm";
import {Button} from "@/components/ui/button";
import {describeCron} from "@/features/database/utils/cron-schedule";
import {CronButton} from "@/features/database/components/cron-button";
import {moveBackupScheduleAction} from "@/features/schedules/actions/move-schedule.action";
import {databaseHref, ScheduleText} from "@/features/schedules/components/upcoming-table";
import {clockLabel, dateTimeLabel, timeLabel} from "@/features/schedules/components/timeline-format";
import {movableTime} from "@/features/schedules/utils/timeline-layout";
import type {ScheduleViewer, TimelineCollision, TimelineLane, TimelineSource} from "@/features/schedules/types";

type CollisionRow = TimelineCollision & {id: string; lane: TimelineLane; members: TimelineSource[]};
type MovableSource = TimelineSource & {databaseId: string; cron: string; suggestion: NonNullable<TimelineSource["suggestion"]>};

const MoveButton = ({source, timeZone}: {source: MovableSource; timeZone: string}) => {
    const router = useRouter();
    const queryClient = useQueryClient();
    const current = movableTime(source.cron);
    const from = current ? clockLabel(current.hour, current.minute) : source.cron;
    const to = clockLabel(source.suggestion.hour, source.suggestion.minute);
    return (
        <ButtonWithConfirm
            title="Move schedule"
            description={`Move ${source.databaseName} from ${from} to ${to}, agent time (${timeZone}): ${describeCron(source.suggestion.cron)}. Next run ${dateTimeLabel.format(new Date(source.suggestion.nextStart))} your time.${source.inherited ? " The database gets its own schedule instead of the project's." : ""}`}
            button={{
                main: {text: `Move to ${to}`, icon: <MoveRight/>, variant: "outline", size: "sm"},
                confirm: {
                    className: "w-full",
                    text: `Yes, move to ${to}`,
                    icon: <Check/>,
                    variant: "default",
                    onClick: async () => {
                        const result = await moveBackupScheduleAction({
                            databaseId: source.databaseId,
                            expectedCron: source.cron,
                            hour: source.suggestion.hour,
                            minute: source.suggestion.minute,
                        });
                        if (result?.data) {
                            toast.success(`${source.databaseName} now runs at ${to}, agent time.`);
                        } else {
                            toast.error(result?.serverError || "Failed to move the schedule.");
                        }
                        await queryClient.invalidateQueries({queryKey: ["schedule-timeline"]});
                        router.refresh();
                    },
                },
                cancel: {className: "w-full", text: "Cancel", icon: <X/>, variant: "outline"},
            }}
        />
    );
};

const SourceLine = ({source, lane, viewer}: {source: TimelineSource; lane: TimelineLane; viewer: ScheduleViewer}) => {
    if (source.foreign || !source.databaseId || !source.projectId || !source.cron) {
        return <span className="text-muted-foreground text-sm">A backup from another organization on this agent</span>;
    }
    const inActiveOrganization = source.organizationId === viewer.activeOrganizationId;
    const canAct = inActiveOrganization && viewer.canManageActiveOrganization;
    const {databaseId, cron, suggestion} = source;
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-40">
                {inActiveOrganization
                    ? <Link href={databaseHref({databaseId, projectId: source.projectId})} className="font-medium hover:underline">{source.databaseName}</Link>
                    : <span className="font-medium">{source.databaseName}</span>}
                <span className="text-muted-foreground ml-2 text-xs"><ScheduleText cron={cron}/></span>
            </span>
            {canAct && (
                <span className="flex items-center gap-2">
                    {suggestion && <MoveButton source={{...source, databaseId, cron, suggestion}} timeZone={lane.agentTimezone ?? "UTC"}/>}
                    {source.noFreeSlot && <span className="text-muted-foreground text-xs">No free slot nearby</span>}
                    <CronButton
                        scope={{type: "database", id: databaseId}}
                        currentCron={source.inherited ? null : cron}
                        queryKey={["schedule-timeline"]}
                        fullBackup={source.backupEngine === "physical" ? {databaseId, currentCron: source.fullBackupCron, fullEveryDays: source.fullEveryDays} : undefined}
                    />
                </span>
            )}
        </div>
    );
};

function collisionColumns(viewer: ScheduleViewer, windowLabel: string, onZoom: (collision: TimelineCollision) => void): ColumnDef<CollisionRow>[] {
    return [
        {
            id: "when",
            header: "When",
            cell: ({row}) => {
                const [[start, end]] = row.original.occurrences;
                const count = row.original.occurrences.length;
                return (
                    <div className="flex flex-col items-start gap-1 whitespace-nowrap">
                        <span>{dateTimeLabel.format(new Date(start))} → {timeLabel.format(new Date(end))}</span>
                        <span className="text-muted-foreground text-xs">{count === 1 ? `Once in the next ${windowLabel}` : `${count} times in the next ${windowLabel}`}</span>
                        <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onZoom(row.original)}>
                            <ZoomIn className="size-3"/> Zoom
                        </Button>
                    </div>
                );
            },
        },
        {
            id: "agent",
            header: "Agent",
            cell: ({row}) => (
                <div className="flex flex-col">
                    <span>{row.original.lane.agentName}</span>
                    <span className="text-muted-foreground text-xs">{row.original.lane.agentTimezone ?? "UTC (timezone unknown)"}</span>
                </div>
            ),
        },
        {
            id: "sources",
            header: "Sources",
            cell: ({row}) => (
                <div className="flex flex-col gap-2 whitespace-normal">
                    {row.original.members.map((source) => <SourceLine key={source.key} source={source} lane={row.original.lane} viewer={viewer}/>)}
                </div>
            ),
        },
    ];
}

export const TimelineCollisions = ({collisions, lanes, viewer, windowLabel, onZoom}: {
    collisions: TimelineCollision[];
    lanes: TimelineLane[];
    viewer: ScheduleViewer;
    windowLabel: string;
    onZoom: (collision: TimelineCollision) => void;
}) => {
    const columns = useMemo(() => collisionColumns(viewer, windowLabel, onZoom), [viewer, windowLabel, onZoom]);
    const rows = useMemo(() => {
        const laneById = new Map(lanes.map((lane) => [lane.agentId, lane]));
        return collisions.flatMap((collision): CollisionRow[] => {
            const lane = laneById.get(collision.agentId);
            if (!lane) return [];
            const sourceByKey = new Map(lane.sources.map((source) => [source.key, source]));
            const members = collision.sourceKeys.flatMap((key) => sourceByKey.get(key) ?? []);
            return [{...collision, id: collision.key, lane, members}];
        });
    }, [collisions, lanes]);
    return (
        <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">
                Collisions <span className="text-muted-foreground font-normal">· worst first · schedules and moves use each agent's time</span>
            </h3>
            {rows.length === 0
                ? <p className="text-muted-foreground rounded-md border py-6 text-center text-sm">No collision on the agents shown</p>
                : <DataTable columns={columns} data={rows} enableSelect={false} enablePagination/>}
        </div>
    );
};
