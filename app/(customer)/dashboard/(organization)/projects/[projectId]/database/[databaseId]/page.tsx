import { PageParams } from "@/types/next";
import { notFound, redirect } from "next/navigation";
import { Page } from "@/features/layout/components/page";
import { db } from "@/db";
import { eq, and, inArray, isNull } from "drizzle-orm";
import * as drizzleDb from "@/db";
import { getOrganizationProjectDatabases } from "@/db/services/project";
import { getActiveMember, getOrganization } from "@/lib/auth/auth";
import { BackupModalProvider } from "@/features/database/components/backup-modal-context";
import { DatabaseContent } from "@/features/database/components/database-content";
import { LogsModalProvider } from "@/features/logs/components/logs-modal-context";
import { maskConfigForDashboard } from "@/features/database/utils/credential-fields";
import { loadPitrStatus } from "@/features/database/services/log-archive.service";
import { supportsPointInTime } from "@/features/database/utils/backup-method";
import { resolveEncryptionSource } from "@/features/database/utils/policy-resolution";
import { backupSuccessRate } from "@/features/database/utils/backup-stats";

export default async function RoutePage(
  props: PageParams<{
    projectId: string;
    databaseId: string;
  }>,
) {
  const { projectId, databaseId } = await props.params;

  const organization = await getOrganization({});
  const activeMember = await getActiveMember();

  if (!organization || !activeMember) {
    notFound();
  }

  const databasesProject = await getOrganizationProjectDatabases({
    organizationSlug: organization.slug,
    projectId: projectId,
  });

  const dbItem = await db.query.database.findFirst({
    where: and(
      inArray(drizzleDb.schemas.backup.id, databasesProject.ids ?? []),
      eq(drizzleDb.schemas.database.id, databaseId),
      eq(drizzleDb.schemas.database.projectId, projectId),
    ),
    with: {
      project: { with: { organization: { columns: { encryption: true } }, storagePolicies: true, alertPolicies: true } },
      retentionPolicy: true,
      alertPolicies: true,
      storagePolicies: true,
      agent: true,
    },
  });

  if (!dbItem) {
    redirect("/dashboard/projects");
  }

  dbItem.config = maskConfigForDashboard(dbItem.dbms, dbItem.config) ?? null;

  const totalBackups = await db
    .select({ count: drizzleDb.schemas.backup.id })
    .from(drizzleDb.schemas.backup)
    .where(eq(drizzleDb.schemas.backup.databaseId, dbItem.id))
    .then((rows) => rows.length);

  const availableBackups = await db
    .select({ count: drizzleDb.schemas.backup.id })
    .from(drizzleDb.schemas.backup)
    .where(
      and(
        eq(drizzleDb.schemas.backup.databaseId, dbItem.id),
        isNull(drizzleDb.schemas.backup.deletedAt),
      ),
    )
    .then((rows) => rows.length);

  const successfulBackups = await db
    .select({ count: drizzleDb.schemas.backup.id })
    .from(drizzleDb.schemas.backup)
    .where(
      and(
        eq(drizzleDb.schemas.backup.databaseId, dbItem.id),
        eq(drizzleDb.schemas.backup.status, "success"),
      ),
    )
    .then((rows) => rows.length);

  const isAlreadyRestore = await db
    .select({ count: drizzleDb.schemas.restoration.id })
    .from(drizzleDb.schemas.restoration)
    .where(
      and(
        eq(drizzleDb.schemas.restoration.databaseId, dbItem.id),
        eq(drizzleDb.schemas.restoration.status, "waiting"),
      ),
    )
    .then((rows) => rows.length > 0);

  const runningBackups = await db
    .select({ count: drizzleDb.schemas.backup.id })
    .from(drizzleDb.schemas.backup)
    .where(
      and(
        eq(drizzleDb.schemas.backup.databaseId, dbItem.id),
        inArray(drizzleDb.schemas.backup.status, ["waiting", "ongoing"]),
      ),
    )
    .then((rows) => rows.length);

  const successRate = backupSuccessRate(totalBackups, successfulBackups, runningBackups);

  const systemSettings = await db.query.setting.findFirst({
    where: eq(drizzleDb.schemas.setting.name, "system"),
    columns: { encryption: true },
  });
  const encryptionEnforcedBy = resolveEncryptionSource({
    system: systemSettings?.encryption,
    organization: dbItem.project?.organization?.encryption,
    project: dbItem.project?.encryption,
  });

  const pitr = supportsPointInTime(dbItem) ? await loadPitrStatus(dbItem.id) : null;

  return (
    <Page>
      <LogsModalProvider>
        <BackupModalProvider>
          <DatabaseContent
            activeMember={activeMember}
            database={dbItem}
            isAlreadyRestore={isAlreadyRestore}
            totalBackups={totalBackups}
            availableBackups={availableBackups}
            successRate={successRate}
            organizationId={organization.id}
            activeOrganizationChannels={[]}
            activeOrganizationStorageChannels={[]}
            encryptionEnforcedBy={encryptionEnforcedBy}
            pitr={pitr}
          />
        </BackupModalProvider>
      </LogsModalProvider>
    </Page>
  );
}
