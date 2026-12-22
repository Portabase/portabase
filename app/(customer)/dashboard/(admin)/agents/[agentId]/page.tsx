import {PageParams} from "@/types/next";
import {
    Page,
    PageContent,
    PageDescription,
    PageTitle,
} from "@/features/layout/components/page";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {eq, isNull} from "drizzle-orm";
import {notFound} from "next/navigation";
import {ButtonDeleteAgent} from "@/features/agents/components/agent-delete-button";
import {capitalizeFirstLetter} from "@/utils/text";
import {generateEdgeKey} from "@/utils/edge_key";
import {getServerUrl} from "@/utils/get-server-url";
import {AgentContentPage} from "@/features/agents/components/agent-content";
import {AgentDialog} from "@/features/agents/components/agent-dialog";
import {AgentOwnerDialog} from "@/features/agents/components/agent-owner-dialog";
import {maskDatabasesSecretsForClient} from "@/features/database/utils/credential-fields";
import {canViewEdgeKey} from "@/features/agents/utils/edge-key-access";
import {computeSystemPermissions} from "@/lib/acl/system-acl";
import {currentUser} from "@/lib/auth/current-user";
import {requireAdmin} from "@/lib/acl/require-admin";


export default async function RoutePage(
    props: PageParams<{ agentId: string }>,
) {
    await requireAdmin();
    const {agentId} = await props.params;

    const agent = await db.query.agent.findFirst({
        where: eq(drizzleDb.schemas.agent.id, agentId),
        with: {
            databases: true,
            organizations: true,
        },
    });

    const organizations = await db.query.organization.findMany({
        where: (fields) => isNull(fields.deletedAt),
        with: {
            members: true,
        },
    });


    if (!agent) {
        notFound();
    }

    agent.databases = maskDatabasesSecretsForClient(agent.databases);

    const ownerOrganization = organizations.find((organization) => organization.id === agent.organizationId) ?? null;
    const organizationOptions = organizations.map(({id, name}) => ({id, name}));

    const organizationIds = agent.organizations.map(org => org.organizationId)

    const permissions = computeSystemPermissions(await currentUser());
    const edgeKey = canViewEdgeKey(permissions, agent, false)
        ? await generateEdgeKey(agent.overrideUrl ?? getServerUrl(), agent)
        : null;

    return (
        <Page>
            <div className="justify-between gap-2 sm:flex">
                <PageTitle className="flex flex-col md:flex-row items-center justify-between w-full ">
                    <div className="min-w-full md:min-w-fit ">
                        {capitalizeFirstLetter(agent.name)}
                    </div>
                    <div className="flex items-center gap-2 md:justify-between w-full ">
                        <div className="flex items-center gap-2">
                            {!ownerOrganization && (
                                <AgentDialog
                                    agent={agent}
                                    typeTrigger={"edit"}
                                    adminView={true}
                                    organizations={organizations}
                                />
                            )}
                            <AgentOwnerDialog
                                agentId={agent.id}
                                currentOwner={ownerOrganization ? {id: ownerOrganization.id, name: ownerOrganization.name} : null}
                                linkedOrganizations={organizationOptions.filter((organization) => organizationIds.includes(organization.id))}
                                organizations={organizationOptions}
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <ButtonDeleteAgent organizationIds={organizationIds} agentId={agentId}
                                               text={"Delete Agent"}/>
                        </div>
                    </div>
                </PageTitle>
            </div>

            {agent.description && (
                <PageDescription className="mt-5 sm:mt-0">
                    {agent.description}
                </PageDescription>
            )}
            <PageContent className="flex flex-col w-full h-full justify-between gap-6">
                <AgentContentPage agent={agent} edgeKey={edgeKey} canDeleteDatabases={!ownerOrganization} canRegenerateKey={permissions.isSuperAdmin || permissions.isAdmin}/>
            </PageContent>
        </Page>
    );
}
