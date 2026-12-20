"use client";

import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {Pause, Play} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {setBackupPausedAction} from "@/features/database/actions/backup-pause.action";

export type BackupPauseButtonProps = {
    databaseId: string;
    paused: boolean;
    iconOnly?: boolean;
};

export const BackupPauseButton = ({databaseId, paused, iconOnly = false}: BackupPauseButtonProps) => {
    const router = useRouter();
    const queryClient = useQueryClient();
    const mutation = useMutation({
        mutationFn: () => setBackupPausedAction({databaseId, paused: !paused}),
        onSuccess: (result) => {
            if (result?.data?.data) {
                toast.success(paused ? "Backup schedule resumed." : "Backup schedule paused.");
                queryClient.invalidateQueries({queryKey: ["database-data", databaseId]});
                router.refresh();
            } else {
                toast.error(result?.serverError || "Failed to update the backup schedule.");
            }
        },
    });
    const label = paused ? "Resume backup schedule" : "Pause backup schedule";
    const button = (
        <Button variant="outline" aria-label={label} disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {paused ? <Play/> : <Pause/>}
            {!iconOnly && (paused ? "Resume" : "Pause")}
        </Button>
    );

    if (!iconOnly) return button;
    return (
        <Tooltip>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
        </Tooltip>
    );
};
