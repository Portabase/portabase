"use server";

import {ActionError, userAction} from "@/lib/safe-actions/actions";
import {ProjectSchema, ProjectSlugSchema} from "@/features/projects/schemas/projects.schema";
import {z} from "zod";
import {ServerActionResult} from "@/types/action-type";
import {db} from "@/db";
import {and, eq, inArray, isNull} from "drizzle-orm";
import {Project} from "@/db/schema/06_project";
import * as drizzleDb from "@/db";
import {Database} from "@/db/schema/07_database";
import {slugify} from "@/utils/slugify";
import {User} from "@/db/schema/02_user";
import {assertCanManageOrganization} from "@/lib/acl/organization-guard";
import {getOrganizationAvailableDatabases} from "@/db/services/database";

/** Owner/admin of the organization; databases must be ones the project form offers (its agents, not in another project). */
async function authorize(user: User, organizationId: string | undefined, databaseIds: string[], projectId?: string) {
    await assertCanManageOrganization(user, organizationId);
    if (databaseIds.length === 0) return;
    const available = new Set((await getOrganizationAvailableDatabases(organizationId!, projectId)).map((d) => d.id));
    if (!databaseIds.every((id) => available.has(id))) throw new ActionError("Database not available");
}

export const checkProjectSlugAction = userAction
    .metadata({audit: false})
    .inputSchema(z.object({organizationId: z.string(), slug: ProjectSlugSchema}))
    .action(async ({parsedInput, ctx}) => {
        await assertCanManageOrganization(ctx.user, parsedInput.organizationId);
        const existing = await db.query.project.findFirst({
            columns: {organizationId: true, name: true},
            where: eq(drizzleDb.schemas.project.slug, parsedInput.slug),
        });
        if (!existing) return {conflict: null};
        return {conflict: existing.organizationId === parsedInput.organizationId
            ? `This slug is already used by ${existing.name}.`
            : "This slug is already in use."};
    });

function isSlugConflict(error: unknown) {
    const cause = error instanceof Error && error.cause ? error.cause : error;
    return typeof cause === "object" && cause !== null &&
        "code" in cause && cause.code === "23505" &&
        "constraint" in cause && cause.constraint === "projects_slug_unique";
}

export const createProjectAction = userAction
    .metadata({audit: {code: 4001, target: {type: "project", idFromResult: (data) => data?.value?.id, organizationId: (input) => input?.organizationId}}})
    .inputSchema(
        z.object({
            data: ProjectSchema,
            organizationId: z.string(),
        })
    )
    .action(async ({parsedInput, ctx}): Promise<ServerActionResult<Project>> => {
        await authorize(ctx.user, parsedInput.organizationId, parsedInput.data.databases);
        try {
            const slug = parsedInput.data.slug ?? slugify(parsedInput.data.name);
            if (!ProjectSlugSchema.safeParse(slug).success) {
                return {success: false, actionError: {message: "Enter a valid project slug.", status: 400}};
            }

            const existingProject = await db.query.project.findFirst({
                where: and(eq(drizzleDb.schemas.project.name, parsedInput.data.name)),
            })

            if (existingProject) {
                return {
                    success: false,
                    actionError: {
                        message: "A project with this name already exists.",
                        status: 400,
                        messageParams: {projectName: parsedInput.data.name},
                    },
                };
            }

            const createdProject = await db.transaction(async (tx) => {
                const [createdProject] = await tx
                    .insert(drizzleDb.schemas.project)
                    .values({
                        name: parsedInput.data.name,
                        slug: slug,
                        organizationId: parsedInput.organizationId,
                        encryption: parsedInput.data.encryption,
                    })
                    .returning();

                if (parsedInput.data.databases.length > 0) {
                    await tx
                        .update(drizzleDb.schemas.database)
                        .set({projectId: createdProject.id})
                        .where(inArray(drizzleDb.schemas.database.id, parsedInput.data.databases));
                }
                return createdProject;
            });

            return {
                success: true,
                value: createdProject,
                actionSuccess: {
                    message: "Project has been successfully created.",
                    messageParams: {projectName: parsedInput.data.name},
                },
            };
        } catch (error) {
            if (isSlugConflict(error)) {
                return {success: false, actionError: {message: "This slug is already in use.", status: 409}};
            }
            return {
                success: false,
                actionError: {
                    message: "Failed to create project.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                    messageParams: {projectName: parsedInput.data.name},
                },
            };
        }
    });


export const updateProjectAction = userAction
    .metadata({audit: {code: 4002, target: {type: "project", id: (input) => input?.projectId}}})
    .inputSchema(
        z.object({
            data: ProjectSchema,
            organizationId: z.string(),
            projectId: z.string(),
        })
    )
    .action(async ({parsedInput, ctx}): Promise<ServerActionResult<Project>> => {
        const project = await db.query.project.findFirst({
            columns: {organizationId: true},
            where: eq(drizzleDb.schemas.project.id, parsedInput.projectId),
        });
        await authorize(ctx.user, project?.organizationId, parsedInput.data.databases, parsedInput.projectId);
        try {
            const updatedProject = await db.transaction(async (tx) => {
                const existing = await tx.query.project.findFirst({
                    where: eq(drizzleDb.schemas.project.id, parsedInput.projectId),
                    with: {
                        databases: {
                            where: isNull(drizzleDb.schemas.database.deletedAt),
                        },
                    },
                });

                if (!existing) {
                    throw new Error("Project not found.");
                }

                const [updatedProject] = await tx
                    .update(drizzleDb.schemas.project)
                    .set({
                        name: parsedInput.data.name,
                        slug: parsedInput.data.slug,
                        encryption: parsedInput.data.encryption,
                    })
                    .where(eq(drizzleDb.schemas.project.id, parsedInput.projectId))
                    .returning();

                const existingDbIds = existing.databases.map((db: Database) => db.id);
                const newDbIds = parsedInput.data.databases;

                const databasesToAdd = newDbIds.filter((id) => !existingDbIds.includes(id));
                const databasesToRemove = existingDbIds.filter((id: string) => !newDbIds.includes(id));

                if (databasesToAdd.length > 0) {
                    await tx.update(drizzleDb.schemas.database).set({projectId: parsedInput.projectId}).where(inArray(drizzleDb.schemas.database.id, databasesToAdd));
                }

                if (databasesToRemove.length > 0) {
                    await tx.update(drizzleDb.schemas.database).set({
                        projectId: null,
                        backupPolicy: null
                    }).where(inArray(drizzleDb.schemas.database.id, databasesToRemove));

                    await tx.delete(drizzleDb.schemas.retentionPolicy)
                        .where(inArray(drizzleDb.schemas.retentionPolicy.databaseId, databasesToRemove)).execute();

                    await tx.delete(drizzleDb.schemas.alertPolicy)
                        .where(inArray(drizzleDb.schemas.alertPolicy.databaseId, databasesToRemove)).execute();

                }
                return updatedProject;
            });

            return {
                success: true,
                value: updatedProject,
                actionSuccess: {
                    message: "Project has been successfully updated.",
                    messageParams: {projectName: parsedInput.data.name},
                },
            };
        } catch (error) {
            if (isSlugConflict(error)) {
                return {success: false, actionError: {message: "This slug is already in use.", status: 409}};
            }
            return {
                success: false,
                actionError: {
                    message: "Failed to update project.",
                    status: 500,
                    cause: error instanceof Error ? error.message : "Unknown error",
                    messageParams: {projectName: parsedInput.data.name},
                },
            };
        }
    });
