import {Badge} from "@/components/ui/badge";
import {cn} from "@/lib/utils";

export type statusBadgeProps = {
    status:
        | "pending"
        | "waiting"
        | "ongoing"
        | "success"
        | "failed"
        | "starting"
        | "streaming"
        | "stalled"
        | "broken"
        | "stopping"
        | "stopped"
        | "off"
}

const STATUS_STYLES: Record<statusBadgeProps["status"], string> = {
    pending: "text-yellow-500 border-yellow-500",
    waiting: "text-yellow-500 border-yellow-500",
    ongoing: "text-orange-500 border-orange-500",
    success: "text-green-500 border-green-500",
    failed: "text-red-500 border-red-500",
    starting: "text-orange-500 border-orange-500",
    streaming: "text-green-500 border-green-500",
    stalled: "text-yellow-500 border-yellow-500",
    broken: "text-red-500 border-red-500",
    stopping: "text-orange-500 border-orange-500",
    stopped: "text-gray-500 border-gray-500",
    off: "text-gray-500 border-gray-500",
};

export const StatusBadge = ({status}: statusBadgeProps) => (
    <Badge variant="outline" className={cn("w-20 justify-center border-2", STATUS_STYLES[status] ?? STATUS_STYLES.pending)}>{status}</Badge>
);
