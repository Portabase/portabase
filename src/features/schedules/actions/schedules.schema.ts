import {z} from "zod";
import {statusEnum} from "@/db/schema/types";

export const ScheduleScopeSchema = z.discriminatedUnion("kind", [
    z.object({kind: z.literal("instance")}),
    z.object({kind: z.literal("organization"), organizationId: z.uuid()}),
    z.object({kind: z.literal("dashboard")}),
]);
export type ScheduleScope = z.infer<typeof ScheduleScopeSchema>;

export const JOB_KINDS = ["backup", "restore"] as const;

export const FetchBackupHistorySchema = z.object({
    scope: ScheduleScopeSchema,
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
    status: z.array(z.enum(statusEnum.enumValues)).optional(),
    statusOperator: z.enum(["is", "is_not"]).optional(),
    kind: z.array(z.enum(JOB_KINDS)).optional(),
    kindOperator: z.enum(["is", "is_not"]).optional(),
    search: z.string().max(200).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
});
export type FetchBackupHistorySchema = z.infer<typeof FetchBackupHistorySchema>;
