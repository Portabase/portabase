import {sql} from "drizzle-orm";
import {db} from "@/db";
import {logger} from "@/lib/logger";

const log = logger.child({module: "init/shared-identifiers"});

export async function separateSharedIdentifiers(): Promise<void> {
    const {rows} = await db.execute<{id: string; name: string}>(sql`
        with source as (
            select d.id, d.agent_database_id, d.created_at, array(
                select organization_id from organization_agents where agent_id = d.agent_id
                union select organization_id from agents where id = d.agent_id and organization_id is not null
                union select organization_id from projects where id = d.project_id
            ) as organizations
            from databases d
            where d.deleted_at is null
        )
        update databases
        set agent_database_id = gen_random_uuid(), updated_at = now()
        from source later
        where databases.id = later.id
          and cardinality(later.organizations) > 0
          and exists (
              select 1 from source first
              where first.agent_database_id = later.agent_database_id
                and (first.created_at, first.id) < (later.created_at, later.id)
                and not first.organizations && later.organizations
          )
        returning databases.id, databases.name`);
    if (rows.length > 0) log.warn({sources: rows}, "Sources sharing an identifier with a source of another organization received their own");
}
