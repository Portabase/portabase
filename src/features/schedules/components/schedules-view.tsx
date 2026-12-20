"use client";

import {startTransition, useEffect, useMemo, useState} from "react";
import {useRouter, useSearchParams} from "next/navigation";
import {isRunning, pollInterval} from "@/features/database/utils/poll-interval";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {UpcomingTable, useStableViewer} from "@/features/schedules/components/upcoming-table";
import {BackupHistoryList} from "@/features/schedules/components/backup-history-list";
import {ScheduleSummary, type RowFilters} from "@/features/schedules/components/schedule-summary";
import {ScheduleTimeline} from "@/features/schedules/components/schedule-timeline";
import {LogsModalProvider} from "@/features/logs/components/logs-modal-context";
import {LogsModal} from "@/features/logs/components/logs-modal";
import type {ScheduleScope} from "@/features/schedules/actions/schedules.schema";
import type {ScheduleViewer, UpcomingBackupRow} from "@/features/schedules/types";

export const SchedulesView = ({rows, viewer: viewerProp, scope: scopeProp}: {rows: UpcomingBackupRow[]; viewer: ScheduleViewer; scope: ScheduleScope}) => {
    const viewer = useStableViewer(viewerProp);
    const scopeKey = JSON.stringify(scopeProp);
    const scope = useMemo(() => JSON.parse(scopeKey) as ScheduleScope, [scopeKey]);
    const searchParams = useSearchParams();
    const router = useRouter();
    const busy = rows.some((row) => row.lastBackup !== null && isRunning(row.lastBackup.status));
    useEffect(() => {
        const timer = setInterval(() => router.refresh(), pollInterval(busy));
        return () => clearInterval(timer);
    }, [router, busy]);
    const [tab, setTab] = useState(["history", "timeline"].includes(searchParams.get("tab") ?? "") ? searchParams.get("tab") as string : "upcoming");
    const [upcomingKey, setUpcomingKey] = useState(0);
    const changeTab = (nextTab: string) => {
        window.history.replaceState(null, "", nextTab === "upcoming" ? window.location.pathname : `${window.location.pathname}?tab=${nextTab}`);
        startTransition(() => setTab(nextTab));
    };
    const showRows = (filters: RowFilters) => {
        const params = new URLSearchParams(filters.map(([type, value]) => [`${type}[is]`, value]));
        window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
        startTransition(() => {
            setTab("upcoming");
            setUpcomingKey((key) => key + 1);
        });
    };

    return (
        <LogsModalProvider>
            <div className="flex flex-col gap-4">
                <ScheduleSummary rows={rows} onShowRows={showRows}/>
                <Tabs value={tab} onValueChange={changeTab}>
                    <TabsList>
                        <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
                        <TabsTrigger value="timeline">Timeline</TabsTrigger>
                        <TabsTrigger value="history">History</TabsTrigger>
                    </TabsList>
                    <TabsContent value="upcoming">
                        <UpcomingTable key={upcomingKey} rows={rows} viewer={viewer}/>
                    </TabsContent>
                    <TabsContent value="timeline">
                        <ScheduleTimeline scope={scope} viewer={viewer}/>
                    </TabsContent>
                    <TabsContent value="history">
                        <BackupHistoryList scope={scope} viewer={viewer}/>
                    </TabsContent>
                </Tabs>
            </div>
            <LogsModal/>
        </LogsModalProvider>
    );
};
