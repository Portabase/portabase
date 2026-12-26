import "server-only";
import {RemoteRefusal} from "@/features/channel/utils/remote-answer";
import { render } from "react-email";
import { createTransporter } from "@/lib/email/helpers";
import type { EventPayload, DispatchResult } from '@/features/notifications/types';
import EmailNotification from "@/components/emails/email-notification";

export async function sendSmtp(
    config: {
        host: string;
        port: number;
        secure?: boolean;
        user?: string;
        password?: string;
        from: string;
        to: string | string[];
        allowSelfSigned?: boolean;
    },
    payload: EventPayload
): Promise<DispatchResult> {

    const transporter = createTransporter({
        host: config.host,
        port: config.port,
        secure: config.secure,
        user: config.user,
        pass: config.password,
        from: config.from,
        allowSelfSigned: config.allowSelfSigned,
    });

    await transporter.verify().catch(refusedBySmtpServer);

    await transporter.sendMail({
        from: config.from,
        to: Array.isArray(config.to) ? config.to.join(", ") : config.to,
        subject: `[${payload.level.toUpperCase()}] ${payload.title}`,
        html: await render(EmailNotification({
            payload: payload
        })),
    }).catch(refusedBySmtpServer);

    return {
        success: true,
        provider: "smtp",
        message: `Email sent: ${config.to}`,
    };
}

function refusedBySmtpServer(error: Error & {response?: string; responseCode?: number; code?: string}): never {
    if (!error.response) throw error;
    throw new RemoteRefusal("SMTP", error.responseCode ?? error.code ?? "unexpected answer", error.response);
}
