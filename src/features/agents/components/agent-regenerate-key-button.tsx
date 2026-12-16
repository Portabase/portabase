"use client";

import {KeyRound} from "lucide-react";
import {useMutation} from "@tanstack/react-query";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {ButtonWithConfirm} from "@/components/common/button-with-confirm";
import {regenerateAgentKeyAction} from "@/features/agents/actions/agents.action";
import {isVersionAtLeast, MIN_AGENT_VERSION_BACKUP_KEY} from "@/features/agents/utils/version";

export type AgentRegenerateKeyButtonProps = {
    agentId: string;
    agentVersion: string | null;
};

export const AgentRegenerateKeyButton = ({agentId, agentVersion}: AgentRegenerateKeyButtonProps) => {
    const router = useRouter();

    const mutation = useMutation({
        mutationFn: () => regenerateAgentKeyAction({agentId}),
        onSuccess: (result) => {
            if (result?.data?.data) {
                toast.success("New edge key generated");
                router.refresh();
            } else {
                toast.error(result?.serverError ?? "Unable to regenerate the key");
            }
        },
    });

    const description = isVersionAtLeast(agentVersion, MIN_AGENT_VERSION_BACKUP_KEY)
        ? "The current key stops working now. The agent stays offline until you redeploy it with the new key (agent 1.24 or later)."
        : `The current key stops working now. The agent stays offline until you redeploy it with the new key (agent 1.24 or later). Restoring backups encrypted before, and existing snapshot repositories, need agent ${MIN_AGENT_VERSION_BACKUP_KEY} or later.`;

    return (
        <ButtonWithConfirm
            title="Regenerate key"
            description={description}
            button={{
                main: {text: "Regenerate key", variant: "outline", icon: <KeyRound/>},
                confirm: {
                    className: "w-full",
                    text: "Regenerate",
                    icon: <KeyRound/>,
                    variant: "destructive",
                    onClick: () => mutation.mutate(),
                },
                cancel: {className: "w-full", text: "Cancel", variant: "outline"},
            }}
            isPending={mutation.isPending}
        />
    );
};
