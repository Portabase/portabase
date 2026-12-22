import {PageParams} from "@/types/next";
import {
    Page,
    PageContent,
    PageHeader,
    PageTitle,
} from "@/features/layout/components/page";
import {currentUser} from "@/lib/auth/current-user";
import {getActiveMember, getOrganization} from "@/lib/auth/auth";
import {notFound} from "next/navigation";
import {Metadata} from "next";
import {OrganizationTabs} from "@/features/organizations/components/organization-tabs";
import {getOrganizationChannels} from "@/db/services/notification-channel";
import {computeOrganizationPermissions} from "@/lib/acl/organization-acl";
import {computeSystemPermissions} from "@/lib/acl/system-acl";
import {getOrganizationStorageChannels} from "@/db/services/storage-channel";
import {DeleteOrganizationButton} from "@/features/organizations/components/organization-delete-button";
import {EditOrganizationDialog} from "@/features/organizations/components/organization-edit-dialog";
import {db} from "@/db";
import {isNull} from "drizzle-orm";
import * as drizzleDb from "@/db";
import {eq} from "drizzle-orm";
import {getOrganizationAgents} from "@/db/services/agent";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {resolveEncryptionSource} from "@/features/database/utils/policy-resolution";
import {DEFAULT_ORGANIZATION_SLUG} from "@/features/organizations/constants";

export const metadata: Metadata = {
    title: "Settings",
};

export default async function RoutePage(props: PageParams<{ slug: string }>) {
    const organization = await getOrganization({});
    const user = await currentUser();
    const activeMember = await getActiveMember();

    if (!organization || !activeMember || !user) {
        notFound();
    }

    const permissions = computeOrganizationPermissions(activeMember);
    const notificationChannels = permissions.canManageNotifications
        ? await getOrganizationChannels(organization.id)
        : [];
    const storageChannels = permissions.canManageStorages
        ? await getOrganizationStorageChannels(organization.id)
        : [];
    const agents = permissions.canManageAgents
        ? await getOrganizationAgents(organization.id)
        : [];

    const organizationWithMembers = await db.query.organization.findFirst({
        where: eq(drizzleDb.schemas.organization.id, organization.id),
        with: {
            projects: {
                where: eq(drizzleDb.schemas.project.isArchived, false),
            },
            members: {
                with: {
                    user: {columns: {id: true, name: true, email: true}},
                },
            },
        },
    });

    if (!organizationWithMembers) notFound();

    const {isSuperAdmin, isAdmin} = computeSystemPermissions(user);
    const listsEveryUser = isSuperAdmin || isAdmin;
    const users = listsEveryUser
        ? await db.query.user.findMany({
            where: (fields) => isNull(fields.deletedAt),
            columns: {id: true, name: true, email: true},
        })
        : organizationWithMembers.members.map((member) => member.user);

    const systemSettings = await db.query.setting.findFirst({
        where: eq(drizzleDb.schemas.setting.name, "system"),
        columns: {encryption: true},
    });
    const encryption = {
        enabled: organizationWithMembers.encryption,
        enforcedBy: resolveEncryptionSource({system: systemSettings?.encryption}),
    };

    return (
        <Page>
            <PageHeader>
                <PageTitle className="flex flex-col md:flex-row items-center justify-between w-full ">
                    <div className="min-w-full md:min-w-fit ">Organization settings</div>
                    <div className="flex items-center gap-2 md:justify-between w-full ">
                        <div className="flex items-center gap-2">
                            {permissions.canManageSettings && (
                                <EditOrganizationDialog
                                    organization={organizationWithMembers}
                                    users={users}
                                    listsEveryUser={listsEveryUser}
                                    currentUser={user}
                                />
                            )}
                        </div>
                        <div className="flex items-center gap-2">
                            {permissions.canManageDangerZone &&
                                organization.slug !== DEFAULT_ORGANIZATION_SLUG && (

                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <div>
                                                <DeleteOrganizationButton
                                                    disabled={organizationWithMembers.projects.length > 0}
                                                    organizationSlug={organization.slug}
                                                />
                                            </div>

                                        </TooltipTrigger>
                                        {organizationWithMembers.projects.length > 0 && (
                                            <TooltipContent>
                                                <p>Your organization has some projects associated with it. Please delete them before deleting the organization.</p>
                                            </TooltipContent>
                                        )}
                                    </Tooltip>

                                )}
                        </div>
                    </div>
                </PageTitle>
            </PageHeader>
            <PageContent>
                <OrganizationTabs
                    activeMember={activeMember}
                    organization={organization}
                    notificationChannels={notificationChannels}
                    storageChannels={storageChannels}
                    agents={agents}
                    encryption={encryption}
                />
            </PageContent>
        </Page>
    );
}
