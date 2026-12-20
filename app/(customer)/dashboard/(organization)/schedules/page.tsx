import type {Metadata} from "next";
import {notFound} from "next/navigation";
import {getActiveMember, getOrganization} from "@/lib/auth/auth";
import {Page, PageContent, PageDescription, PageHeader, PageTitle} from "@/features/layout/components/page";
import {listUpcomingBackups} from "@/features/schedules/services/upcoming.service";
import {getScheduleViewer} from "@/features/schedules/services/viewer";
import {SchedulesView} from "@/features/schedules/components/schedules-view";

export const metadata: Metadata = {
    title: "Schedules",
};

export default async function RoutePage() {
    const [organization, activeMember] = await Promise.all([getOrganization({}), getActiveMember()]);
    if (!organization || !activeMember) notFound();
    const [rows, viewer] = await Promise.all([listUpcomingBackups([organization.id]), getScheduleViewer(false)]);
    return (
        <Page>
            <PageHeader>
                <PageTitle>Schedules</PageTitle>
            </PageHeader>
            <PageDescription>When the backups of this organization run next, and how the last ones went.</PageDescription>
            <PageContent>
                <SchedulesView rows={rows} viewer={viewer} scope={{kind: "organization", organizationId: organization.id}}/>
            </PageContent>
        </Page>
    );
}
