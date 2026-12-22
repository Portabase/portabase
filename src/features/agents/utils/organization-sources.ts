type AssignedSource = { project: { organizationId: string } | null };

export function sourcesOfOrganization<T extends AssignedSource>(
    agent: { organizationId: string | null; databases: T[] },
    organizationId: string,
): Omit<T, "project">[] {
    const ownsAgent = agent.organizationId === organizationId;
    return agent.databases
        .filter(({project}) => ownsAgent || project === null || project.organizationId === organizationId)
        .map(({project: _project, ...source}) => source);
}
