"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Setting } from "@/db/schema/01_setting";
import { SettingsEmailSection } from "@/features/settings/components/email-section";
import { SettingsStorageSection } from "@/features/settings/components/storage-section";
import { StorageChannelWith } from "@/db/schema/12_storage-channel";
import {AlarmClock, AlertTriangle, MailboxIcon, Save, ScrollText} from "lucide-react";
import {SettingsAuditSection} from "@/features/settings/components/audit-section";
import { SettingsNotificationSection } from "@/features/settings/components/notification-section";
import { NotificationChannelWith } from "@/db/schema/09_notification-channel";
import type { MasterKeyRotationState } from "@/utils/master-key-rotation.plan";
import {useAcl} from "@/lib/acl/acl-context";
import {Alert, AlertDescription} from "@/components/ui/alert";

export type SettingsTabsProps = {
    settings: Setting;
    storageChannels: StorageChannelWith[];
    rotation: MasterKeyRotationState;
    notificationChannels: NotificationChannelWith[];
};

export const SettingsTabs = ({ settings, storageChannels, notificationChannels, rotation }: SettingsTabsProps) => {
    const {isDemoEnabled} = useAcl();

    const router = useRouter();
    const searchParams = useSearchParams();

    const [tab, setTab] = useState<string>(() => searchParams.get("tab") ?? "email");

    useEffect(() => {
        const newTab = searchParams.get("tab") ?? "email";
        setTab(newTab);
    }, [searchParams]);

    const handleChangeTab = (value: string) => {
        router.push(`?tab=${value}`);
    };

    const tabs = [
        {
            name: "System Email",
            value: "email",
            icon: MailboxIcon,
            content: <SettingsEmailSection settings={settings} />,
        },
        {
            name: "Storage",
            value: "storage",
            icon: Save,
            content: <SettingsStorageSection storageChannels={storageChannels} settings={settings} rotation={rotation} />,
        },
        {
            name: "Notification",
            value: "notification",
            icon: AlarmClock,
            content: <SettingsNotificationSection notificationChannels={notificationChannels} settings={settings} />,
        },
        {
            name: "Audit",
            value: "audit",
            icon: ScrollText,
            content: <SettingsAuditSection storageChannels={storageChannels} notificationChannels={notificationChannels} settings={settings} />,
        },
    ];

    if (isDemoEnabled) {
        return (
            <div className="h-full mt-3">
                <Alert variant="default">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5"/>
                    <AlertDescription>
                        System settings are not available in demo mode.
                    </AlertDescription>
                </Alert>
            </div>
        );
    }


    return (
        <div className="h-full mt-3">
            <Tabs className="h-full gap-4" value={tab} onValueChange={handleChangeTab}>
                <TabsList className="w-full">
                    {tabs.map(({ icon: Icon, name, value }) => (
                        <TabsTrigger key={value} value={value} className="w-full flex items-center gap-1.5">
                            <Icon className="size-4 shrink-0" />
                            <span className="hidden sm:inline">{name}</span>
                        </TabsTrigger>
                    ))}
                </TabsList>

                {tabs.map((t) => (
                    <TabsContent key={t.value} value={t.value} className="h-full">
                        {t.content}
                    </TabsContent>
                ))}
            </Tabs>
        </div>
    );
};
