import {PageParams} from "@/types/next";
import {Page, PageContent, PageHeader, PageTitle} from "@/features/layout/components/page";
import {notFound} from "next/navigation";
import {getOrganization} from "@/lib/auth/auth";
import {Metadata} from "next";
import {db} from "@/db";
import {MigrationTool} from "@/features/migration/components/migration-tool";
import {maskDatabasesSecretsForClient} from "@/features/database/utils/credential-fields";
import {REPLICA_ENGINES} from "@/features/database/utils/backup-method";

export const metadata: Metadata = {
    title: "Projects",
};

export default async function RoutePage(props: PageParams<{}>) {

    const organization = await getOrganization({});

    if (!organization) {
        notFound();
    }

    const projects = await db.query.project.findMany({
        where: (project, {eq, and, not}) =>
            and(
                eq(project.organizationId, organization.id),
                not(eq(project.isArchived, true))
            ),
        with: {
            organization: true,
            databases: {
                where: (database, { isNull, not, inArray, and }) =>
                    and(
                        isNull(database.deletedAt),
                        not(inArray(database.dbms, ["valkey", "redis"])),
                        not(inArray(database.backupEngine, [...REPLICA_ENGINES]))
                    ),

                with: {
                    backups: {
                        where: (backup, { isNull, eq, and }) =>
                            and(
                                isNull(backup.deletedAt),
                                eq(backup.status, "success")
                            ),
                        orderBy: (backup, {desc}) => [desc(backup.createdAt)],
                        limit: 15,
                    }
                }
            },
        },
    });

    for (const p of projects) {
        p.databases = maskDatabasesSecretsForClient(p.databases);
    }

    return (
        <Page>
            <PageHeader className="flex flex-col items-start justify-between mb-6">
                <PageTitle className="mb-2">
                    Database Migration
                </PageTitle>
                <p className="text-sm text-muted-foreground">
                    Copy backups from a source project to a target database. They become restore points of that database: restore one from its backup list.
                </p>
            </PageHeader>
            <PageContent>
                <MigrationTool projects={projects}/>
            </PageContent>
        </Page>
    );
}