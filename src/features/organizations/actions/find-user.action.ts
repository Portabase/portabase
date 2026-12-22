"use server";

import {and, eq, isNull, sql} from "drizzle-orm";
import {z} from "zod";
import {db} from "@/db";
import {type User, user} from "@/db/schema/02_user";
import {assertCanManageOrganization} from "@/lib/acl/organization-guard";
import {userAction} from "@/lib/safe-actions/actions";

export type MemberOption = Pick<User, "id" | "name" | "email">;

export const findUserByEmailAction = userAction
    .metadata({audit: false})
    .inputSchema(z.object({organizationId: z.uuid(), email: z.string().trim().pipe(z.email())}))
    .action(async ({parsedInput: {organizationId, email}, ctx}): Promise<MemberOption | null> => {
        await assertCanManageOrganization(ctx.user, organizationId, "canManageUsers");
        const [found] = await db
            .select({id: user.id, name: user.name, email: user.email})
            .from(user)
            .where(and(eq(sql`lower(${user.email})`, email.toLowerCase()), isNull(user.deletedAt)))
            .limit(1);
        return found ?? null;
    });
