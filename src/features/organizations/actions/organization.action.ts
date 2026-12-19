"use server";

import {userAction} from "@/lib/safe-actions/actions";
import {CreateOrganizationSchema, UpdateOrganizationSchema} from "@/features/organizations/schemas/organization.schema";
import {ServerActionResult} from "@/types/action-type";
import {z} from "zod";
import {db} from "@/db";
import {and, eq, inArray, or} from "drizzle-orm";
import {auth, checkSlugOrganization, createOrganization} from "@/lib/auth/auth";
import {slugify} from "@/utils/slugify";
import {Organization} from "@/db/schema/03_organization";
import * as drizzleDb from "@/db";
import {getUserOrganization} from "@/db/services/organization";
import {organizationHasProjects, organizationOwnsSharedAgents, SHARED_AGENTS_DELETE_REFUSED} from "@/lib/api-v1/services/organizations";
import {assertCanManageOrganization} from "@/lib/acl/organization-guard";
import {
    DEFAULT_ORGANIZATION_DELETE_REFUSED,
    DEFAULT_ORGANIZATION_SLUG,
    DEFAULT_ORGANIZATION_SLUG_LOCKED,
} from "@/features/organizations/constants";

export const getMyOrganizationAction = userAction
    .metadata({audit: false}).inputSchema(z.object({})).action(async ({ctx}): Promise<ServerActionResult<Organization>> => {
    const org = await getUserOrganization(ctx.user.id);
    if (!org) {
        return {success: false, actionError: {message: "No organisation found.", status: 404}};
    }
    return {success: true, value: org as Organization};
});

export const createOrganizationAction = userAction
    .metadata({audit: {code: 3001, target: {type: "organization", idFromResult: (data) => data?.value?.id}}}).inputSchema(CreateOrganizationSchema).action(async ({parsedInput}): Promise<ServerActionResult<Organization>> => {
    try {
        const slug = slugify(parsedInput.name);
        if (!await checkSlugOrganization(slug)) {
            return {
                success: false,
                actionError: {
                    message: "Slug is already taken",
                    status: 500,
                    messageParams: {message: "Error creating the organization"},
                },
            };
        }

        let createdOrganization: Organization;

        try {
            createdOrganization = await createOrganization(parsedInput.name, slug) as unknown as Organization;
        } catch (authError: any) {
            return {
                success: false,
                actionError: {
                    message: authError.message || "Authentication service error.",
                    status: authError.status || 500,
                    cause: "auth_error",
                    messageParams: {message: authError.message},
                },
            };
        }

        return {
            success: true,
            value: createdOrganization,
            actionSuccess: {
                message: "Organization has been successfully created.",
                messageParams: {organizationId: createdOrganization!.id},
            },
        };
    } catch (error) {
        return {
            success: false,
            actionError: {
                message: "Failed to create organization.",
                status: 500,
                messageParams: {message: "Error creating the organization"},
            },
        };
    }
});

export const updateOrganizationAction = userAction
    .metadata({audit: {code: 3002, input: (input) => ({members: input?.data?.members}), target: {type: "organization", id: (input) => input?.organizationId}}})
    .inputSchema(
        z.object({
            data: UpdateOrganizationSchema,
            organizationId: z.string(),
        })
    )
    .action(async ({parsedInput, ctx}): Promise<ServerActionResult<Organization>> => {
        await assertCanManageOrganization(ctx.user, parsedInput.organizationId);

        try {
            const newUserList = parsedInput.data.users;
            const organization = await db.query.organization.findFirst({
                where: eq(drizzleDb.schemas.organization.id, parsedInput.organizationId),
                with: {
                    members: true,
                }
            });

            if (!organization) {
                return {
                    success: false,
                    actionError: {
                        message: "Organization not found.",
                        status: 404,
                        cause: "not_found",
                    },
                };
            }
            if (organization.slug === DEFAULT_ORGANIZATION_SLUG && parsedInput.data.slug !== DEFAULT_ORGANIZATION_SLUG) {
                return {
                    success: false,
                    actionError: {
                        message: DEFAULT_ORGANIZATION_SLUG_LOCKED,
                        status: 400,
                        cause: "bad_request",
                    },
                };
            }
            if (newUserList !== undefined) {
                const existingItemIds = organization.members
                    .filter((member) => member.userId !== ctx.user.id)
                    .map((member) => member.userId);
                const usersToAdd = newUserList.filter((id) => !existingItemIds.includes(id));
                const usersToRemove = existingItemIds.filter((id) => !newUserList.includes(id));

                if (usersToAdd.length > 0) {
                    for (const userToAdd of usersToAdd) {
                        await auth.api.addMember({
                            body: {
                                userId: userToAdd,
                                role: "member",
                                organizationId: organization.id,
                            },

                        });
                    }
                }
                if (usersToRemove.length > 0) {
                    await db.delete(drizzleDb.schemas.member).where(and(inArray(drizzleDb.schemas.member.userId, usersToRemove), eq(drizzleDb.schemas.member.organizationId, organization.id))).execute();

                }
            }
            const updatedOrganization = await db
                .update(drizzleDb.schemas.organization)
                .set({
                    name: parsedInput.data.name,
                    slug: parsedInput.data.slug,
                })
                .where(eq(drizzleDb.schemas.organization.id, parsedInput.organizationId))
                .returning()
                .execute();

            return {
                success: true,
                value: updatedOrganization as unknown as Organization,
                actionSuccess: {
                    message: "Organization has been successfully updated.",
                    messageParams: {organizationId: organization.id},
                },
            };
        } catch (error) {
            return {
                success: false,
                actionError: {
                    message: "Failed to update organization.",
                    status: 500,
                    cause: "server_error",
                    messageParams: {message: "Error updating the organization"},
                },
            };
        }
    });

class OrganizationNotFoundError extends Error {
    constructor(organizationId: string) {
        super(`Organization not found or delete failed: ${organizationId}`);
        this.name = "OrganizationNotFoundError";
    }
}

class DefaultOrganizationError extends Error {
    constructor() {
        super(DEFAULT_ORGANIZATION_DELETE_REFUSED);
        this.name = "DefaultOrganizationError";
    }
}

class OrganizationHasProjectsError extends Error {
    constructor() {
        super("Your organization has some projects associated with it. Please delete them before deleting the organization.");
        this.name = "OrganizationHasProjectsError";
    }
}

class OrganizationHasSharedAgentsError extends Error {
    constructor() {
        super(SHARED_AGENTS_DELETE_REFUSED);
        this.name = "OrganizationHasSharedAgentsError";
    }
}

export async function deleteOrganizationService(organizationId: string): Promise<Organization> {
    const organization = await db.query.organization.findFirst({
        where: eq(drizzleDb.schemas.organization.id, organizationId),
        columns: {id: true, slug: true},
    });

    if (!organization) {
        throw new OrganizationNotFoundError(organizationId);
    }

    if (organization.slug === DEFAULT_ORGANIZATION_SLUG) {
        throw new DefaultOrganizationError();
    }

    if (await organizationHasProjects(organizationId)) {
        throw new OrganizationHasProjectsError();
    }

    if (await organizationOwnsSharedAgents(organizationId)) {
        throw new OrganizationHasSharedAgentsError();
    }

    const [deleted] = await db
        .delete(drizzleDb.schemas.organization)
        .where(eq(drizzleDb.schemas.organization.id, organizationId))
        .returning();

    if (!deleted) {
        throw new OrganizationNotFoundError(organizationId);
    }

    return deleted;
}

export const deleteOrganizationAction = userAction
    .metadata({audit: {code: 3003, input: (input) => ({slug: input?.slug}), target: {type: "organization", id: (input) => input?.id}}}).inputSchema(
    z.object({
        id: z.string().optional(),
        slug: z.string().optional(),
    }).refine((input) => Boolean(input.id || input.slug), {
        message: "An organization id or slug is required.",
    })
).action(
    async ({parsedInput, ctx}): Promise<ServerActionResult<Organization>> => {
        const conditions = [];
        if (parsedInput.id) {
            conditions.push(eq(drizzleDb.schemas.organization.id, parsedInput.id));
        }
        if (parsedInput.slug) {
            conditions.push(eq(drizzleDb.schemas.organization.slug, parsedInput.slug));
        }

        const org = await db.query.organization.findFirst({
            where: or(...conditions),
        });

        await assertCanManageOrganization(ctx.user, org?.id, "canManageDangerZone");

        try {
            if (!org) {
                return {
                    success: false,
                    actionError: {
                        message: "Organization not found.",
                        status: 404,
                        cause: "not_found",
                    },
                };
            }

            const deletedOrganization = await deleteOrganizationService(org.id);

            return {
                success: true,
                value: deletedOrganization,
                actionSuccess: {
                    message: "Organization has been successfully deleted.",
                    messageParams: {organizationId: deletedOrganization.id},
                },
            };
        } catch (error) {
            if (error instanceof DefaultOrganizationError) {
                return {
                    success: false,
                    actionError: {
                        message: error.message,
                        status: 403,
                        cause: "forbidden",
                    },
                };
            }
            if (error instanceof OrganizationHasProjectsError || error instanceof OrganizationHasSharedAgentsError) {
                return {
                    success: false,
                    actionError: {
                        message: error.message,
                        status: 409,
                        cause: "conflict",
                    },
                };
            }
            return {
                success: false,
                actionError: {
                    message: "Failed to delete organization due to a server error.",
                    status: 500,
                    cause: "server_error",
                    messageParams: {message: "Internal server error while deleting the organization"},
                },
            };
        }
    }
);
