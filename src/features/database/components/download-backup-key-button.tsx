"use client";

import {KeyRound} from "lucide-react";
import {useMutation} from "@tanstack/react-query";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {downloadDatabaseBackupKeyAction} from "@/features/agents/actions/keys.action";

const LABEL = "Download this database's backup key (decrypts backups made by agent 1.29.0 or later: portabase decrypt --key <file>)";

export const DownloadBackupKeyButton = ({databaseId}: {databaseId: string}) => {
    const download = useMutation({
        mutationFn: async () => {
            const result = await downloadDatabaseBackupKeyAction({databaseId});
            const inner = result?.data;
            if (result?.serverError || !inner?.success) {
                toast.error(result?.serverError ?? (inner && !inner.success ? inner.message : "Download failed"));
                return;
            }
            const bytes = Uint8Array.from(atob(inner.data), (character) => character.charCodeAt(0));
            const url = URL.createObjectURL(new Blob([bytes], {type: "application/octet-stream"}));
            const link = document.createElement("a");
            link.href = url;
            link.download = inner.fileName;
            link.click();
            URL.revokeObjectURL(url);
        },
    });

    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <span>
                    <Button
                        variant="outline"
                        aria-label={LABEL}
                        disabled={download.isPending}
                        onClick={() => download.mutate()}
                    >
                        <KeyRound/>
                    </Button>
                </span>
            </TooltipTrigger>
            <TooltipContent>{LABEL}</TooltipContent>
        </Tooltip>
    );
};
