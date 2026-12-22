import {PageParams} from "@/types/next";
import {
    Page,
    PageContent,
    PageDescription,
    PageTitle,
} from "@/features/layout/components/page";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {eq} from "drizzle-orm";
import {notFound} from "next/navigation";
import {ButtonDeleteAgent} from "@/features/agents/components/agent-delete-button";
import {capitalizeFirstLetter} from "@/utils/text";
import {generateEdgeKey} from "@/utils/edge_key";
import {getServerUrl} from "@/utils/get-server-url";
import {AgentContentPage} from "@/features/agents/components/agent-content";
import {AgentDialog} from "@/features/agents/components/agent-dialog";
import {sourcesOfOrganization} from "@/features/agents/utils/organization-sources";
import {maskDatabasesSecretsForClient} from "@/features/database/utils/credential-fields";
import {getActiveMember, getOrganization} from "@/lib/auth/auth";
import {canViewEdgeKey} from "@/features/agents/utils/edge-key-access";
import {currentUser} from "@/lib/auth/current-user";
import {computeOrganizationPermissions} from "@/lib/acl/organization-acl";
import {computeSystemPermissions} from "@/lib/acl/system-acl";


export default async function RoutePage(
    props: PageParams<{ agentId: string }>,
) {
    const {agentId} = await props.params;

    const organization = await getOrganization({});
    const user = await currentUser();
    const activeMember = await getActiveMember();

    if (!organization || !activeMember || !user) {
        notFound();
    }

    const {canManageAgents} = computeOrganizationPermissions(activeMember);

    if (!canManageAgents) {
        notFound();
    }

    const storedAgent = await db.query.agent.findFirst({
        where: eq(drizzleDb.schemas.agent.id, agentId),
        with: {
            databases: {with: {project: {columns: {organizationId: true}}}},
            organizations: true,
        },
    });


    if (!storedAgent) {
        notFound();
    }

    const agent = {
        ...storedAgent,
        databases: maskDatabasesSecretsForClient(sourcesOfOrganization(storedAgent, organization.id)),
    };

    const hasAccess =
        agent.organizationId === organization.id ||
        agent.organizations.some(org => org.organizationId === organization.id);

    if (!hasAccess) {
        notFound();
    }

    const managesOwningOrganization = agent.organizationId === organization.id;
    const edgeKey = canViewEdgeKey(computeSystemPermissions(user), agent, managesOwningOrganization)
        ? await generateEdgeKey(agent.overrideUrl ?? getServerUrl(), agent)
        : null;

    return (
        <Page>
            <div className="justify-between gap-2 sm:flex">
                <PageTitle className="flex flex-col md:flex-row items-center justify-between w-full ">
                    <div className="min-w-full md:min-w-fit ">
                        {capitalizeFirstLetter(agent.name)}
                    </div>
                    {managesOwningOrganization && (
                        <div className="flex items-center gap-2 md:justify-between w-full ">
                            <div className="flex items-center gap-2">
                                <AgentDialog
                                    agent={agent}
                                    typeTrigger={"edit"}
                                />
                            </div>
                            <div className="flex items-center gap-2">
                                <ButtonDeleteAgent organizationId={organization.id ?? null} agentId={agentId}
                                                   text={"Delete Agent"}/>
                            </div>
                        </div>
                    )}
                </PageTitle>
            </div>

            {agent.description && (
                <PageDescription className="mt-5 sm:mt-0">
                    {agent.description}
                </PageDescription>
            )}
            <PageContent className="flex flex-col w-full h-full justify-between gap-6">
                <AgentContentPage agent={agent} edgeKey={edgeKey} canDeleteDatabases={managesOwningOrganization} canRegenerateKey={managesOwningOrganization}/>
            </PageContent>
        </Page>
    );
}
