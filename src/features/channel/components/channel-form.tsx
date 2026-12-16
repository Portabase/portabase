"use client";

import {useEffect} from "react";
import {useRouter} from "next/navigation";
import {useMutation} from "@tanstack/react-query";
import {Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage, useZodForm} from "@/components/ui/form";
import {ButtonWithLoading} from "@/components/common/button-with-loading";
import {Input} from "@/components/ui/input";
import {Switch} from "@/components/ui/switch";
import {MIN_READABLE_PATHS_AGENT_VERSION} from "@/features/agents/utils/version";

import {
    addStorageChannelAction, updateStorageChannelAction
} from "@/features/channel/components/storages/channel.action";
import {toast} from "sonner";
import {OrganizationWithMembers} from "@/db/schema/03_organization";
import {Button} from "@/components/ui/button";
import {NotificationChannelWith} from "@/db/schema/09_notification-channel";
import {cn} from "@/lib/utils";
import {Card} from "@/components/ui/card";
import {ArrowLeft} from "lucide-react";
import {StorageChannelWith} from "@/db/schema/12_storage-channel";
import {
    NotificationChannelFormSchema, NotificationChannelFormType, StorageChannelFormSchema, StorageChannelFormType
} from "@/features/channel/schemas/channel-form.schema";
import {
    ChannelKind,
    renderChannelForm
} from "@/features/channel/components/channels-helpers";
import {storageProviders} from "@/features/channel/components/channels-storage-helper";
import {notificationProviders} from "@/features/channel/components/channels-notification-helper";
import {
    ChannelTestButton
} from "@/features/channel/components/channel-test-button";
import {
    addNotificationChannelAction, updateNotificationChannelAction
} from "@/features/channel/components/notifications/channel.action";
import {useReportFormDirty} from "@/hooks/use-report-form-dirty";


type NotifierFormProps = {
    onSuccessAction?: (channelId: string) => void;
    onCancelAction?: () => void;
    organization?: OrganizationWithMembers;
    defaultValues?: NotificationChannelWith | StorageChannelWith
    adminView?: boolean
    kind: ChannelKind
    onDirtyChange?: (dirty: boolean) => void;
    submitLabel?: string;
    onProviderChange?: (provider?: string) => void;
};

export const ChannelForm = ({onSuccessAction, onCancelAction, organization, defaultValues, kind, onDirtyChange, submitLabel, onProviderChange}: NotifierFormProps) => {

    const router = useRouter();
    const isCreate = !Boolean(defaultValues);
    const channelFormSchema = kind == "notification" ? NotificationChannelFormSchema : StorageChannelFormSchema;

    const form = useZodForm({
        schema: channelFormSchema,
        // @ts-expect-error — defaultValues type is a union of notification/storage channel types
        defaultValues: defaultValues ? {...defaultValues} : kind === "storage" ? {enabled: true, readablePaths: false} : {enabled: true},
    });
    useReportFormDirty(form, onDirtyChange, "provider");

    const mutationAddNotificationChannel = useMutation({
        mutationFn: async (values: NotificationChannelFormType | StorageChannelFormType) => {

            const payload = {
                data: values,
                ...(organization && {organizationId: organization.id}),
                ...((defaultValues && {id: defaultValues.id}))
            };


            let result: any;

            if (kind === "notification") {
                // @ts-expect-error — payload type varies between notification and storage
                result = isCreate ? await addNotificationChannelAction(payload) : await updateNotificationChannelAction(payload);
            } else if (kind === "storage") {
                // @ts-expect-error — payload type varies between notification and storage
                result = isCreate ? await addStorageChannelAction(payload) : await updateStorageChannelAction(payload);
            } else {
                toast.error("An error occurred");
                return;
            }

            const inner = result?.data;

            if (inner?.success) {
                toast.success(inner.actionSuccess?.message);
                form.reset(form.getValues());
                onSuccessAction?.(inner.value.id);
                router.refresh();
            } else {
                toast.error(inner?.actionError?.message);
            }
        }
    });

    const channel = form.watch();
    const provider = form.watch("provider");

    useEffect(() => {
        onProviderChange?.(provider);
    }, [onProviderChange, provider]);

    const channelTypes = kind === "notification" ? notificationProviders : storageProviders
    const selectedProviderDetails = channelTypes.find(t => t.value === provider);
    const isFormValid = channelFormSchema.safeParse(channel).success;

    if (isCreate && !provider) {
        return (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 py-4">
                {channelTypes.filter(p => p.value !== "local").map((type) => {
                    const Icon = type.icon;
                    return (
                        <Card
                            key={type.value}
                            className={cn(
                                "relative flex flex-col items-center justify-center gap-3 p-4 transition-all border",
                                type.preview
                                    ? "cursor-not-allowed bg-muted/60 border-border text-muted-foreground"
                                    : "cursor-pointer bg-background hover:bg-accent/40 hover:border-primary/50"
                            )}
                            onClick={() => {
                                if (type.preview) return;
                                form.setValue("provider", type.value as any, {shouldDirty: true});
                                form.setValue("config", {});
                            }}
                        >

                            {type.preview && (
                                <div
                                    className="absolute bottom-0 right-0 overflow-hidden w-20 h-20 pointer-events-none">
                                    <div
                                        className="absolute bottom-0 right-0 w-38 h-5 flex items-center justify-center
                                            transform -rotate-45 translate-x-14 -translate-y-4"
                                        style={{backgroundColor: "#FE6702"}}
                                    >
                                        <span className="text-white text-[7px] pr-3 font-medium text-center w-full">COMING SOON</span>
                                    </div>
                                </div>
                            )}
                            <div
                                className={cn(
                                    "h-14 w-14 rounded-full flex items-center justify-center transition-colors",
                                    type.preview
                                        ? "bg-muted"
                                        : "bg-accent text-accent-foreground"
                                )}
                            >
                                <Icon
                                    className={cn(
                                        "h-8 w-8",
                                        type.preview ? "text-muted-foreground" : "text-foreground"
                                    )}
                                />
                            </div>
                            <span
                                className={cn(
                                    "font-medium text-sm text-center leading-tight",
                                    type.preview ? "text-muted-foreground" : "text-foreground"
                                )}
                            >
                                {type.label}
                            </span>
                        </Card>

                    );
                })}
            </div>
        );
    }

    return (
        <Form
            form={form}
            className="flex flex-col gap-4"
            onSubmit={async (values) => {
                await mutationAddNotificationChannel.mutateAsync(values);
            }}
        >
            <div className="flex items-center gap-3 mb-2 p-3 bg-secondary/30 rounded-lg border border-border">
                {selectedProviderDetails && (
                    <div
                        className="h-10 w-10 bg-background rounded-full flex items-center justify-center border border-border shadow-sm">
                        <selectedProviderDetails.icon className="h-6 w-6"/>
                    </div>
                )}
                <div className="flex-1">
                    <p className="text-sm font-medium">Configuring {selectedProviderDetails?.label}</p>
                    <p className="text-xs text-muted-foreground">{isCreate ? "New Channel" : "Edit Channel"}</p>
                </div>
                {isCreate && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                            form.reset({
                                name: form.getValues("name"),
                                enabled: form.getValues("enabled"),
                            });
                        }}
                    >
                        <ArrowLeft className="h-4 w-4 mr-2"/>
                        Change
                    </Button>
                )}
            </div>

            <FormField
                control={form.control}
                name="name"
                render={({field}) => (
                    <FormItem>
                        <FormLabel>Channel Name *</FormLabel>
                        <FormControl>
                            <Input {...field} placeholder={`e.g. ${selectedProviderDetails?.label} Channel`}
                                   value={field.value ?? ""}/>
                        </FormControl>
                        <FormMessage/>
                    </FormItem>
                )}
            />

            <FormField
                control={form.control}
                name="provider"
                render={({field}) => (
                    <input type="hidden" {...field} value={field.value || ""}/>
                )}
            />

            {renderChannelForm(provider, form)}

            {kind === "storage" && (
                <FormField
                    control={form.control}
                    name="readablePaths"
                    render={({field}) => (
                        <FormItem>
                            <FormLabel>Readable folder names</FormLabel>
                            <FormControl>
                                <Switch checked={field.value ?? false} onCheckedChange={field.onChange}/>
                            </FormControl>
                            <FormDescription>
                                {`New backups are stored under the project and database names instead of an opaque folder. Anyone who can list this storage sees these names. Existing backups stay where they are. Needs agent ${MIN_READABLE_PATHS_AGENT_VERSION} or later; older agents keep the opaque path.`}
                            </FormDescription>
                            <FormMessage/>
                        </FormItem>
                    )}
                />
            )}

            <div className="flex justify-between mt-4">
                <div>
                    <ChannelTestButton
                        kind={kind}
                        organizationId={organization?.id}
                        channel={channel}
                        isFormValid={isFormValid}
                    />
                </div>
                <div className="flex gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                            onCancelAction?.();
                            form.reset();
                        }}
                    >
                        Cancel
                    </Button>
                    <ButtonWithLoading type="submit" isPending={mutationAddNotificationChannel.isPending}>
                        {submitLabel ?? `${isCreate ? "Add" : "Save"} Channel`}
                    </ButtonWithLoading>
                </div>

            </div>
        </Form>
    );
};
