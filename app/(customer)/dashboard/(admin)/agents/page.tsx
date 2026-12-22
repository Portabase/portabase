import {PageParams} from "@/types/next";
import {AgentList} from "@/features/agents/components/agent-list";
import {Page, PageActions, PageContent, PageHeader, PageTitle} from "@/features/layout/components/page";
import {notFound} from "next/navigation";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {desc, eq, not} from "drizzle-orm";
import {Metadata} from "next";
import {AgentDialog} from "@/features/agents/components/agent-dialog";
import {maskDatabasesSecretsForClient} from "@/features/database/utils/credential-fields";
import {requireAdmin} from "@/lib/acl/require-admin";

export const metadata: Metadata = {
    title: "Agents",
};

export default async function RoutePage(props: PageParams<{}>) {
    await requireAdmin();

    const agents = await db.query.agent.findMany({
        where: not(eq(drizzleDb.schemas.agent.isArchived, true)),
        with: {
            databases: true
        },
        orderBy: (fields) => desc(fields.lastContact),
    });
    const organizationNames = new Map(
        (await db.select({id: drizzleDb.schemas.organization.id, name: drizzleDb.schemas.organization.name})
            .from(drizzleDb.schemas.organization))
            .map((organization) => [organization.id, organization.name]),
    );

    if (!agents) {
        notFound();
    }

    // Never send secret credential fields to the browser.
    for (const a of agents) {
        a.databases = maskDatabasesSecretsForClient(a.databases);
    }

    return (
        <Page>
            <PageHeader>
                <PageTitle>Agents</PageTitle>
                {agents.length > 0 && (
                    <PageActions>
                         <AgentDialog typeTrigger={"create"} />
                    </PageActions>
                )}
            </PageHeader>
            <PageContent>
                {agents.length > 0 ? (
                    <AgentList agents={agents.map((agent) => ({
                        ...agent,
                        ownerName: agent.organizationId ? organizationNames.get(agent.organizationId) ?? "Organization" : "System",
                    }))}/>
                ) : (
                     <AgentDialog typeTrigger="empty"/>
                )}
            </PageContent>
        </Page>
    );
}