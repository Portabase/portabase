"use client";

import { ReactNode, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import { Separator } from "@/components/ui/separator";
import { CountBadge } from "@/components/common/count-badge";
import Link from "next/link";
import { AlertPolicy } from "@/db/schema/10_alert-policy";
import { StoragePolicy } from "@/db/schema/13_storage-policy";
import { NotificationChannel } from "@/db/schema/09_notification-channel";
import { StorageChannel } from "@/db/schema/12_storage-channel";
import { ChannelKind, getChannelTextBasedOnKind } from "@/features/channel/components/channels-helpers";
import { ChannelPoliciesForm } from "@/features/database/components/channels-policy-form";
import { PolicyType } from "@/features/database/schemas/channels-policy.schema";
import {
    createAlertPoliciesAction,
    createStoragePoliciesAction,
    deleteAlertPoliciesAction,
    deleteStoragePoliciesAction,
    updateAlertPoliciesAction,
    updateStoragePoliciesAction,
} from "@/features/database/actions/channels-policy.action";
import { PolicyScope } from "@/features/database/schemas/policy-scope.schema";

type ChannelPoliciesModalProps = {
    scope: PolicyScope;
    alertPolicies?: AlertPolicy[];
    storagePolicies?: StoragePolicy[];
    channels: NotificationChannel[] | StorageChannel[];
    organizationId: string;
    kind: ChannelKind;
    icon: ReactNode;
    queryKey: unknown[];
    isBackupOnly?: boolean;
    inheritedChannelNames?: string[];
};

export const ChannelPoliciesModal = ({ icon, kind, scope, alertPolicies, storagePolicies, channels, organizationId, queryKey, isBackupOnly, inheritedChannelNames = [] }: ChannelPoliciesModalProps) => {
    const [open, setOpen] = useState(false);
    const [isDirty, setIsDirty] = useState(false);
    const queryClient = useQueryClient();
    const router = useRouter();
    const channelText = getChannelTextBasedOnKind(kind);
    const triggerLabel = inheritedChannelNames.length > 0 ? `${channelText} policies · inherited from the project` : `${channelText} policies`;

    const channelsFiltered = channels.filter((c) => c.enabled);
    const channelIds = channelsFiltered.map((c) => c.id);

    const defaultPolicies: PolicyType[] =
        kind === "notification"
            ? (alertPolicies ?? [])
                  .filter((p) => channelIds.includes(p.notificationChannelId))
                  .map(({ notificationChannelId, eventKinds, enabled }) => ({
                      channelId: notificationChannelId,
                      eventKinds,
                      enabled,
                  }))
            : (storagePolicies ?? [])
                  .filter((p) => channelIds.includes(p.storageChannelId))
                  .map(({ storageChannelId, enabled }) => ({ channelId: storageChannelId, enabled }));

    const activePolicies = kind === "notification"
        ? alertPolicies?.filter((p) => channelIds.includes(p.notificationChannelId))
        : storagePolicies?.filter((p) => channelIds.includes(p.storageChannelId));

    const mutation = useMutation({
        mutationFn: async (policies: PolicyType[]) => {
            const payload = policies.map((p) =>
                kind === "notification" ? p : { ...p, eventKinds: undefined },
            );

            const toAdd = payload.filter((p) => !defaultPolicies.some((d) => d.channelId === p.channelId));
            const toRemove = defaultPolicies.filter((d) => !payload.some((p) => p.channelId === d.channelId));
            const toUpdate = payload.filter((p) => {
                const existing = defaultPolicies.find((d) => d.channelId === p.channelId);
                return existing && (existing.eventKinds !== p.eventKinds || existing.enabled !== p.enabled);
            });

            const results = await Promise.allSettled(
                kind === "notification"
                    ? [
                          toAdd.length > 0
                              ? createAlertPoliciesAction({ scope, alertPolicies: toAdd })
                              : null,
                          toUpdate.length > 0
                              ? updateAlertPoliciesAction({ scope, alertPolicies: toUpdate })
                              : null,
                          toRemove.length > 0
                              ? deleteAlertPoliciesAction({ scope, alertPolicies: toRemove })
                              : null,
                      ]
                    : [
                          toAdd.length > 0
                              ? createStoragePoliciesAction({ scope, storagePolicies: toAdd })
                              : null,
                          toUpdate.length > 0
                              ? updateStoragePoliciesAction({ scope, storagePolicies: toUpdate })
                              : null,
                          toRemove.length > 0
                              ? deleteStoragePoliciesAction({ scope, storagePolicies: toRemove })
                              : null,
                      ],
            );

            const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
            if (rejected) throw new Error(rejected.reason?.message || "Network or server error");

            const failed = results
                .filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled")
                .map((r) => r.value)
                .filter((v): v is { data: { success: false; actionError: any } } => v !== null && v.data?.success === false);

            if (failed.length > 0) throw new Error(failed[0].data.actionError?.message || "One or more operations failed");
        },
        onSuccess: () => {
            toast.success("Policies saved successfully");
            queryClient.invalidateQueries({ queryKey });
            router.refresh();
            setOpen(false);
        },
        onError: (error: any) => {
            toast.error(error.message || "Failed to save policies");
        },
    });

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <DialogTrigger asChild>
                        <Button variant="outline" aria-label={triggerLabel} onClick={() => setOpen(true)} className="relative">
                            {icon}
                            <CountBadge count={activePolicies?.length ?? 0} />
                        </Button>
                    </DialogTrigger>
                </TooltipTrigger>
                <TooltipContent>{triggerLabel}</TooltipContent>
            </Tooltip>
            <DialogContent preventOutsideClose={isDirty}>
                <DialogHeader>
                    <DialogTitle>{channelText} policies</DialogTitle>
                    <DialogDescription>
                        Add and manage your database {channelText.toLowerCase()} policies
                    </DialogDescription>
                    <Separator className="mt-3 mb-3" />
                    {inheritedChannelNames.length > 0 && (
                        <p className="text-sm text-muted-foreground">
                            Inherited from the project: {inheritedChannelNames.join(", ")}. Add a policy here to override it.
                        </p>
                    )}
                    <ChannelPoliciesForm
                        onDirtyChange={setIsDirty}
                        channels={channelsFiltered.map((c) => ({ id: c.id, name: c.name, provider: c.provider }))}
                        defaultPolicies={defaultPolicies}
                        kind={kind}
                        isBackupOnly={isBackupOnly}
                        isPending={mutation.isPending}
                        onSave={mutation.mutateAsync}
                        onCancel={() => setOpen(false)}
                        noChannelsMessage={
                            <p className="text-xs text-muted-foreground max-w-xs">
                                Please{" "}
                                <Link
                                    href="/dashboard/settings"
                                    className="underline underline-offset-4 hover:text-primary transition-colors"
                                >
                                    configure {channelText.toLowerCase()} channels
                                </Link>{" "}
                                in your organization settings first.
                            </p>
                        }
                    />
                </DialogHeader>
            </DialogContent>
        </Dialog>
    );
};
