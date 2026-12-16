import { z } from "zod";

export const ProjectSlugSchema = z.string().regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lowercase letters, numbers and single hyphens between words.",
);

export const ProjectSchema = z.object({
    name: z.string().nonempty("Name is required"),
    slug: ProjectSlugSchema.optional(),
    databases: z.array(z.string()),
    encryption: z.boolean().optional(),
});

export type ProjectType = z.infer<typeof ProjectSchema>;
