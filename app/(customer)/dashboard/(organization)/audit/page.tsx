import type {Metadata} from "next";
import {notFound} from "next/navigation";
import {getActiveMember, getOrganization} from "@/lib/auth/auth";
import {computeOrganizationPermissions} from "@/lib/acl/organization-acl";
import {Page, PageContent, PageHeader, PageTitle} from "@/features/layout/components/page";
import {AuditLogsList} from "@/features/audit/components/audit-logs-list";
import {auditFiltersConfig} from "@/features/audit/filters-config";

export const metadata: Metadata = {
    title: "Audit logs",
};

export default async function RoutePage() {
    const organization = await getOrganization({});
    const activeMember = await getActiveMember();
    if (!organization || !activeMember || !computeOrganizationPermissions(activeMember).canManageSettings) {
        notFound();
    }
    return (
        <Page>
            <PageHeader>
                <PageTitle>Audit logs</PageTitle>
            </PageHeader>
            <PageContent>
                <AuditLogsList scope={{kind: "organization", organizationId: organization.id}} filtersConfig={auditFiltersConfig()}/>
            </PageContent>
        </Page>
    );
}
