import "server-only";

import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { Agent, agent, organizationAgent } from "@/db/schema/08_agent";
import { type Database, database } from "@/db/schema/07_database";
import { project } from "@/db/schema/06_project";

export async function getOrganizationAgents(organizationId: string) {
  const isDisplayed = and(
    isNotNull(database.id),
    or(
      eq(agent.organizationId, organizationId),
      isNull(database.projectId),
      eq(project.organizationId, organizationId),
    ),
  );
  return (await db
    .select({
      id: agent.id,
      name: agent.name,
      organizationId: agent.organizationId,
      keyGeneration: agent.keyGeneration,
      slug: agent.slug,
      healthErrorCount: agent.healthErrorCount,
      description: agent.description,
      isArchived: agent.isArchived,
      lastContact: agent.lastContact,
      version: agent.version,
      updatedAt: agent.updatedAt,
      createdAt: agent.createdAt,
      deletedAt: agent.deletedAt,
      databases: sql<Pick<Database, "id" | "name" | "dbms">[]>`
                COALESCE(
                    json_agg(json_build_object('id', ${database.id}, 'name', ${database.name}, 'dbms', ${database.dbms}))
                        FILTER (WHERE ${isDisplayed}),
                    '[]'
                )
            `,
    })
    .from(organizationAgent)
    .innerJoin(agent, eq(organizationAgent.agentId, agent.id))
    .leftJoin(database, eq(database.agentId, agent.id))
    .leftJoin(project, eq(project.id, database.projectId))
    .groupBy(agent.id)
    .orderBy(desc(agent.createdAt))
    .where(
      and(
        eq(organizationAgent.organizationId, organizationId),
        eq(agent.isArchived, false),
      ),
    )) as unknown as Agent[];
}
