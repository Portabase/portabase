"use client";

import {useState} from "react";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {Info} from "lucide-react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {ButtonWithLoading} from "@/components/common/button-with-loading";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import type {Setting} from "@/db/schema/01_setting";
import type {StorageChannelWith} from "@/db/schema/12_storage-channel";
import type {NotificationChannelWith} from "@/db/schema/09_notification-channel";
import {MultiSelect} from "@/components/common/multi-select";
import {AUDIT_CATALOG, isAlertable} from "@/features/audit/catalog";
import {getChannelIcon} from "@/features/channel/components/channels-helpers";
import {updateAuditSettingsAction} from "@/features/settings/actions/audit-settings.action";

const NONE = "none";

const ALERTABLE = Object.entries(AUDIT_CATALOG).filter(([code]) => isAlertable(Number(code)));
const CODE_OPTIONS = ALERTABLE.map(([code, entry]) => ({value: code, label: `${code} ${entry.title}`}));
const CRITICAL_CODES = ALERTABLE.filter(([, entry]) => entry.severity === "critical").map(([code]) => code);

type AuditSectionProps = {
    settings: Setting;
    storageChannels: StorageChannelWith[];
    notificationChannels: NotificationChannelWith[];
};

export const SettingsAuditSection = ({settings, storageChannels, notificationChannels}: AuditSectionProps) => {
    const router = useRouter();
    const [channelId, setChannelId] = useState(settings.auditStorageChannelId ?? NONE);
    const [alertChannelId, setAlertChannelId] = useState(settings.auditAlertChannelId ?? NONE);
    const [alertCodes, setAlertCodes] = useState<string[]>(settings.auditAlertCodes.length > 0 ? settings.auditAlertCodes.filter(isAlertable).map(String) : CRITICAL_CODES);
    const [saving, setSaving] = useState(false);

    const save = async () => {
        setSaving(true);
        const result = await updateAuditSettingsAction({
            auditStorageChannelId: channelId === NONE ? null : channelId,
            auditAlertChannelId: alertChannelId === NONE ? null : alertChannelId,
            auditAlertCodes: alertChannelId === NONE ? [] : alertCodes.map(Number),
        });
        setSaving(false);
        const inner = result?.data;
        if (inner?.success) {
            toast.success(inner.actionSuccess?.message);
            router.refresh();
        } else {
            toast.error(result?.serverError ?? inner?.actionError?.message ?? "Request failed");
        }
    };

    return (
        <div className="flex flex-col gap-4">
            <Alert>
                <Info className="h-4 w-4"/>
                <AlertTitle>Off-site copy of the audit log</AlertTitle>
                <AlertDescription>
                    <p>
                        Each day is sealed after midnight (UTC), encrypted with the backup root key and uploaded to this storage channel with a manifest of its hashes.
                        Decrypt a file with <code>portabase decrypt --key backup_root_key.bin</code> and keep a copy of that key: without it the archives cannot be read.
                    </p>
                </AlertDescription>
            </Alert>
            <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">Storage channel</span>
                <Select value={channelId} onValueChange={setChannelId}>
                    <SelectTrigger className="w-full sm:w-96">
                        <SelectValue placeholder="No off-site copy"/>
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={NONE}>No off-site copy</SelectItem>
                        {storageChannels.map((channel) => (
                            <SelectItem key={channel.id} value={channel.id}>
                                <span className="flex items-center gap-2">{getChannelIcon(channel.provider)}{channel.name}</span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">Alert channel</span>
                <Select value={alertChannelId} onValueChange={setAlertChannelId}>
                    <SelectTrigger className="w-full sm:w-96">
                        <SelectValue placeholder="No alerts"/>
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={NONE}>No alerts</SelectItem>
                        {notificationChannels.map((channel) => (
                            <SelectItem key={channel.id} value={channel.id}>
                                <span className="flex items-center gap-2">{getChannelIcon(channel.provider)}{channel.name}</span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            {alertChannelId !== NONE && (
                <div className="flex flex-col gap-2">
                    <span className="text-sm font-medium">Codes that send an alert</span>
                    <MultiSelect options={CODE_OPTIONS} defaultValue={alertCodes} onValueChange={setAlertCodes} placeholder="Select codes"/>
                    <span className="text-muted-foreground text-xs">At most one alert per code every 5 minutes; the next one reports how many were skipped. Notification deliveries (85xx) never send alerts.</span>
                </div>
            )}
            <div>
                <ButtonWithLoading isPending={saving} onClick={save}>Save</ButtonWithLoading>
            </div>
        </div>
    );
};
