"use client"
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Info} from "lucide-react";
import {ButtonWithLoading} from "@/components/common/button-with-loading";
import {useRouter} from "next/navigation";
import {Setting} from "@/db/schema/01_setting";
import {
    Form,
    FormControl,
    FormDescription,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
    useZodForm
} from "@/components/ui/form";
import {StorageChannelWith} from "@/db/schema/12_storage-channel";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {useMutation} from "@tanstack/react-query";
import {
    DefaultStorageSchema,
    DefaultStorageType
} from "@/features/settings/schemas/storage.schema";
import {getChannelIcon} from "@/features/channel/components/channels-helpers";
import {
    updateStorageSettingsAction
} from "@/features/settings/actions/storage.action";
import {toast} from "sonner";
import {Switch} from "@/components/ui/switch";
import {
    cancelMasterKeyRotationAction,
    downloadBackupRootKeyAction,
    downloadLegacyMasterKeyAction,
    downloadMasterKeyAction,
    requestMasterKeyRotationAction,
} from "@/features/agents/actions/keys.action";
import type {MasterKeyRotationState} from "@/utils/master-key-rotation.plan";
import Link from "next/link";
import {Button} from "@/components/ui/button";

export type SettingsStorageSectionProps = {
    settings: Setting;
    storageChannels: StorageChannelWith[];
    rotation: MasterKeyRotationState;
};

export const SettingsStorageSection = ({settings, storageChannels, rotation}: SettingsStorageSectionProps) => {
    const router = useRouter();

    const rotationMutation = useMutation({
        mutationFn: async (request: boolean) => {
            const result = await (request ? requestMasterKeyRotationAction() : cancelMasterKeyRotationAction());
            const inner = result?.data;
            if (result?.serverError || !inner?.success) {
                toast.error(result?.serverError ?? inner?.message ?? "Request failed");
                return;
            }
            toast.success(inner.message);
            router.refresh();
        },
    });

    const form = useZodForm({
        schema: DefaultStorageSchema,
        defaultValues: {
            storageChannelId: settings.defaultStorageChannelId ?? undefined,
            encryption: settings.encryption ?? false
        }
    });


    const mutation = useMutation({
        mutationFn: async (values: DefaultStorageType) => {
            const result = await updateStorageSettingsAction({name: "system", data: values})
            const inner = result?.data;

            if (inner?.success) {
                toast.success(inner.actionSuccess?.message);
                router.refresh();
            } else {
                toast.error(inner?.actionError?.message);
            }
        }
    });


    const handleDownload = async (download: typeof downloadMasterKeyAction, fileName: string) => {
        const result = await download();
        const inner = result?.data;

        if (result?.serverError || !inner?.success) {
            toast.error(result?.serverError ?? inner?.message ?? "Download failed");
            return;
        }

        const byteCharacters = atob(inner.data as string);
        const byteNumbers = new Array(byteCharacters.length)
            .fill(null)
            .map((_, i) => byteCharacters.charCodeAt(i));

        const blob = new Blob([new Uint8Array(byteNumbers)], {
            type: "application/octet-stream",
        });

        const url = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
    };

    return (
        <div className="flex flex-col h-full">
            <Alert className="mt-3">
                <Info className="h-4 w-4"/>
                <AlertTitle>Informations</AlertTitle>
                <AlertDescription>
                    The default storage channel will be used by default to store your backups if no storage policy is
                    configured at the database level. </AlertDescription>
            </Alert>
            <div className="flex flex-col h-full py-4 gap-3">
                <Form
                    className="space-y-4"
                    form={form}
                    onSubmit={async (values) => {
                        await mutation.mutateAsync(values);
                    }}
                >
                    <div className="flex flex-wrap items-center gap-3">
                        <FormField
                            control={form.control}
                            name="storageChannelId"
                            render={({field}) => (
                                <FormItem className="flex-grow">
                                    <FormLabel>Default Storage Provider</FormLabel>
                                    <Select value={field.value} onValueChange={field.onChange}>
                                        <SelectTrigger className="w-full h-full mb-0">
                                            <SelectValue placeholder="Select a default storage channel"/>
                                        </SelectTrigger>
                                        <SelectContent>
                                            {storageChannels.map((channel) => (
                                                <SelectItem key={channel.id} value={channel.id}>
                                                    <div className="flex items-center gap-2">
                                                        {getChannelIcon(channel.provider)}
                                                        <span className="font-medium">{channel.name}</span>
                                                        <span
                                                            className="text-[9px] uppercase bg-secondary px-1.5 py-0.5 rounded">
                                                            {channel.provider}
                                                          </span>
                                                    </div>
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="encryption"
                            render={({field}) => (
                                <FormItem>
                                    <FormLabel>Encrypt all backups</FormLabel>
                                    <FormControl>
                                        <Switch
                                            checked={field.value}
                                            onCheckedChange={field.onChange}
                                        />
                                    </FormControl>
                                    <FormDescription>
                                        Organizations, projects and databases can also enable encryption individually.
                                    </FormDescription>
                                    <FormMessage/>
                                </FormItem>
                            )}
                        />
                    </div>

                    <ButtonWithLoading className="flex-shrink-0 w-full sm:w-auto" type="submit">
                        Confirm
                    </ButtonWithLoading>
                </Form>

                <div className="flex flex-col gap-2">
                    <span className="text-sm font-medium ">
                        Download instance <button
                        type="button"
                        onClick={() => handleDownload(downloadMasterKeyAction, "master_key.bin")}
                        className="text-sm hover:text-muted-foreground underline underline-offset-4 transition-colors w-fit"
                    >
                        Master Key
                    </button>
                    </span>
                    <span className="text-sm font-medium">
                        Download instance <button
                        type="button"
                        onClick={() => handleDownload(downloadBackupRootKeyAction, "backup_root_key.bin")}
                        className="hover:text-muted-foreground w-fit text-sm underline underline-offset-4 transition-colors"
                    >
                        Backup Root Key
                    </button>
                    </span>
                    {rotation.hasLegacyKey && (
                        <span className="text-sm font-medium">
                            Download instance <button
                            type="button"
                            onClick={() => handleDownload(downloadLegacyMasterKeyAction, "legacy_master_key.bin")}
                            className="hover:text-muted-foreground w-fit text-sm underline underline-offset-4 transition-colors"
                        >
                            Legacy Key
                        </button>
                        </span>
                    )}
                    <div className="flex flex-col gap-2 pt-2">
                        {rotation.requested ? (
                            <div className="flex items-center gap-3">
                                <span className="text-sm">The master key will be rotated at the next restart.</span>
                                <Button type="button" variant="outline" size="sm" disabled={rotationMutation.isPending} onClick={() => rotationMutation.mutate(false)}>
                                    Cancel
                                </Button>
                            </div>
                        ) : (
                            <Button
                                type="button"
                                variant="outline"
                                className="w-fit"
                                disabled={rotation.legacyAgents.length > 0 || rotationMutation.isPending}
                                onClick={() => rotationMutation.mutate(true)}
                            >
                                Rotate master key
                            </Button>
                        )}
                        {!rotation.requested && rotation.legacyAgents.length > 0 && (
                            <div className="text-muted-foreground text-sm">
                                Legacy agents to regenerate first:{" "}
                                {rotation.legacyAgents.map((agent, index) => (
                                    <span key={agent.id}>
                                        {index > 0 && ", "}
                                        <Link href={`/dashboard/agents/${agent.id}`} className="underline underline-offset-4">{agent.name}</Link>
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                    <span className="text-sm text-muted-foreground">
                        Learn how to decrypt your backups in the{" "}
                        <a
                            href="https://portabase.io/docs/cli#backup-decryption-decrypt"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-4 hover:text-foreground transition-colors"
                        >
                            documentation
                        </a>
                        .
                    </span>
                </div>
            </div>
        </div>
    );
};
