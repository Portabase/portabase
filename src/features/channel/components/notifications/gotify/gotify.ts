import {RemoteRefusal} from "@/features/channel/utils/remote-answer";
import type {EventPayload, DispatchResult} from '@/features/notifications/types';

export async function sendGotify(
    config: { gotifyServerUrl: string; gotifyAppToken: string },
    payload: EventPayload
): Promise<DispatchResult> {
    const {gotifyServerUrl, gotifyAppToken} = config;

    const baseUrl = gotifyServerUrl.replace(/\/$/, "");

    const body = {
        title: `[${payload.level.toUpperCase()}] ${payload.title}`,
        message: `${payload.message}\n\n${payload.data ? `Data:\n${JSON.stringify(payload.data, null, 2)}` : ''}`,
        priority: payload.level === 'critical' ? 8 : payload.level === 'warning' ? 5 : 2,
    };

    const res = await fetch(`${baseUrl}/message?token=${gotifyAppToken}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: {'Content-Type': 'application/json'},
    });

    if (!res.ok) throw new RemoteRefusal("Gotify", res.status, await res.text());

    return {
        success: true,
        provider: 'gotify',
        message: 'Sent to Gotify',
    };
}
