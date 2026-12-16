import type {Agent} from "@/db/schema/08_agent";
import type {SystemPermissions} from "@/lib/acl/system-acl";

export function canViewEdgeKey(
    permissions: Pick<SystemPermissions, "isSuperAdmin" | "isAdmin">,
    agent: Pick<Agent, "organizationId" | "keyGeneration">,
    managesOwningOrganization: boolean,
): boolean {
    if (permissions.isSuperAdmin) return true;
    if (agent.keyGeneration === 0) return false;
    if (permissions.isAdmin) return true;
    return agent.organizationId !== null && managesOwningOrganization;
}
