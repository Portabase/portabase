"use client";

import {useMutation} from "@tanstack/react-query";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {Label} from "@/components/ui/label";
import {Switch} from "@/components/ui/switch";
import {StorageChannelWith} from "@/db/schema/12_storage-channel";
import {updateStorageChannelAction} from "@/features/channel/components/storages/channel.action";
import {
    READABLE_PATHS_DESCRIPTION,
    READABLE_PATHS_LABEL
} from "@/features/channel/components/readable-paths-copy";

export const LocalReadablePathsSwitch = ({channel}: {channel: StorageChannelWith}) => {
    const router = useRouter();

    const mutation = useMutation({
        mutationFn: async (readablePaths: boolean) => {
            const result = await updateStorageChannelAction({
                id: channel.id,
                data: {
                    name: channel.name,
                    provider: "local",
                    config: channel.config as Record<string, never>,
                    enabled: channel.enabled,
                    readablePaths,
                },
            });
            const inner = result?.data;

            if (inner?.success) {
                toast.success(inner.actionSuccess?.message);
                router.refresh();
            } else {
                toast.error(inner?.actionError?.message);
            }
        },
    });

    return (
        <div className="flex flex-col gap-2 mb-6">
            <Label htmlFor="local-readable-paths">{READABLE_PATHS_LABEL}</Label>
            <Switch
                id="local-readable-paths"
                checked={channel.readablePaths}
                disabled={mutation.isPending}
                onCheckedChange={(checked) => mutation.mutate(checked)}
            />
            <p className="text-sm text-muted-foreground">{READABLE_PATHS_DESCRIPTION}</p>
        </div>
    );
};
