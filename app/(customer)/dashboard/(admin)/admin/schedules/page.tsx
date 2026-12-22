import type {Metadata} from "next";
import {Page, PageContent, PageDescription, PageHeader, PageTitle} from "@/features/layout/components/page";
import {listUpcomingBackups} from "@/features/schedules/services/upcoming.service";
import {getScheduleViewer} from "@/features/schedules/services/viewer";
import {SchedulesView} from "@/features/schedules/components/schedules-view";
import {requireAdmin} from "@/lib/acl/require-admin";

export const metadata: Metadata = {
    title: "Schedules",
};

export default async function RoutePage() {
    await requireAdmin();
    const [rows, viewer] = await Promise.all([listUpcomingBackups(null), getScheduleViewer(true)]);
    return (
        <Page>
            <PageHeader>
                <PageTitle>Schedules</PageTitle>
            </PageHeader>
            <PageDescription>When backups run next across every organization, and how the last ones went.</PageDescription>
            <PageContent>
                <SchedulesView rows={rows} viewer={viewer} scope={{kind: "instance"}}/>
            </PageContent>
        </Page>
    );
}
