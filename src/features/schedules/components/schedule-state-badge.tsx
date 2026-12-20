import {Badge} from "@/components/ui/badge";
import type {BackupScheduleState} from "@/features/database/utils/policy-resolution";

export const STATE_LABELS: Record<BackupScheduleState, string> = {
    active: "Active",
    paused: "Paused",
    method_conflict: "Suspended: method conflict",
    agent_too_old: "Suspended: agent too old",
    none: "Not scheduled",
};

const STATE_CLASSES: Record<BackupScheduleState, string> = {
    active: "border-green-600/50 bg-green-400/10 text-green-600",
    paused: "border-amber-600/50 bg-amber-400/10 text-amber-600",
    method_conflict: "border-red-600/50 bg-red-400/10 text-red-600",
    agent_too_old: "border-red-600/50 bg-red-400/10 text-red-600",
    none: "",
};

export const ScheduleStateBadge = ({state}: {state: BackupScheduleState}) => (
    <Badge variant="outline" className={STATE_CLASSES[state]}>{STATE_LABELS[state]}</Badge>
);
