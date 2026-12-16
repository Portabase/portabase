import {z} from "zod";

export const SmtpChannelConfigSchema = z.object({
    host: z.string().min(1, "Host is required"),
    port: z.coerce.number().min(1, "Port is required"),
    user: z.string().optional(),
    password: z.string().optional(),
    from: z.string().min(1, "From is required"),
    to: z.string().min(1, "To is required"),
    allowSelfSigned: z.boolean().optional(),
});
