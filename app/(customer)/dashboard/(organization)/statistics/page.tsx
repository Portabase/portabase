import { Metadata } from "next";
import { notFound } from "next/navigation";
import { StatsLayout } from "@/features/stats/layouts/stats-layout";
import {
  getCriticalAlerts24h,
  getTotalNotifications24h,
} from "@/features/stats/queries/alerts.queries";
import {
  getDatabasesAvailability,
  getAgentsAvailability,
} from "@/features/stats/queries/availability.queries";
import {
  getBackupCounts,
  getBackupEvolution,
} from "@/features/stats/queries/backup.queries";
import { getStorageTreemap } from "@/features/stats/queries/storage.queries";
import { getDatabaseUsage } from "@/features/stats/queries/database-usage.queries";
import { getAgentsWithRecentHealthchecks } from "@/features/stats/queries/agents-status.queries";
import {
  getProjectsCount,
  getRestorationsCount,
} from "@/features/stats/queries/project.queries";
import { getNotificationHistory } from "@/db/services/notification-log";
import {
  getAgentLinkAccess,
  getDashboardViewer,
  type DashboardScope,
} from "@/features/stats/queries/scope.queries";
import { getOrganization } from "@/lib/auth/auth";
import {
  Page,
  PageContent,
  PageHeader,
  PageTitle,
} from "@/features/layout/components/page";
import { refreshDashboardViews } from "@/features/stats/queries/views.queries";
import { listUpcomingBackups } from "@/features/schedules/services/upcoming.service";
import { getScheduleViewer } from "@/features/schedules/services/viewer";
import { UpcomingBackupsCard } from "@/features/schedules/components/upcoming-backups-card";

export const metadata: Metadata = { title: "Statistics" };

export default async function RoutePage() {
  const organization = await getOrganization({});
  if (!organization) notFound();

  const scope: DashboardScope = [organization.id];

  const [
    { total: alerts24h },
    { total: totalNotifications24h },
    dbStats,
    agentStats,
    backupCounts,
    evolution,
    storageTreemap,
    databaseUsage,
    agents,
    recentAlerts,
    projectsCount,
    restorationsCount,
    agentAccess,
    ,
    upcomingBackups,
    scheduleViewer,
  ] = await Promise.all([
    getCriticalAlerts24h(scope),
    getTotalNotifications24h(scope),
    getDatabasesAvailability(scope),
    getAgentsAvailability(scope),
    getBackupCounts(scope),
    getBackupEvolution(scope),
    getStorageTreemap(scope),
    getDashboardViewer().then((viewer) => getDatabaseUsage(scope, viewer)),
    getAgentsWithRecentHealthchecks(scope),
    getNotificationHistory({
      level: "critical",
      limit: 5,
      organizationIds: scope,
    }),
    getProjectsCount(scope),
    getRestorationsCount(scope),
    getAgentLinkAccess(),
    refreshDashboardViews(),
    listUpcomingBackups(scope, { withLastBackup: false }),
    getScheduleViewer(false),
  ]);

  return (
    <Page>
      <PageHeader>
        <PageTitle>{organization.name}</PageTitle>
      </PageHeader>
      <PageContent className="flex flex-col gap-y-4">
        <StatsLayout
          agentAccess={agentAccess}
          upcomingBackups={
            <UpcomingBackupsCard
              rows={upcomingBackups.filter((row) => row.nextRunAt !== null).slice(0, 8)}
              scheduledCount={upcomingBackups.filter((row) => row.state === "active").length}
              viewer={scheduleViewer}
              href="/dashboard/schedules"
              historyScope={{ kind: "organization", organizationId: organization.id }}
            />
          }
          data={{
            alerts24h,
            totalNotifications24h,
            dbStats,
            agentStats,
            backupCounts,
            evolution,
            storageTreemap,
            databaseUsage,
            agents,
            recentAlerts: recentAlerts ?? [],
            organizationCount: 1,
            projectsCount,
            restorationsCount,
          }}
        />
      </PageContent>
    </Page>
  );
}
