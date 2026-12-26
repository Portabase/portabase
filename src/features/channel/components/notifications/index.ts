import "server-only";
import {RemoteRefusal} from "@/features/channel/utils/remote-answer";
import {redactSecrets} from "@/lib/api-v1/validation/channel-utils";
import {logger} from "@/lib/logger";
import type {ProviderKind, EventPayload, DispatchResult} from '@/features/notifications/types';
import {sendSlack} from './slack';
import {sendSmtp} from './smtp';
import {sendDiscord} from "@/features/channel/components/notifications/discord";
import {sendTelegram} from "@/features/channel/components/notifications/telegram";
import {sendGotify} from "@/features/channel/components/notifications/gotify";
import {sendNtfy} from "@/features/channel/components/notifications/ntfy";
import {sendWebhook} from "@/features/channel/components/notifications/webhook";
import {sendNextcloud} from "@/features/channel/components/notifications/nextcloud";
import {sendPushover} from "@/features/channel/components/notifications/pushover";
import {sendTeams} from "@/features/channel/components/notifications/teams"
import {sendApprise} from "@/features/channel/components/notifications/apprise";
import {sendHealthchecks} from "@/features/channel/components/notifications/healthchecks";

const log = logger.child({module: "features/channel/notifications"});

const handlers: Record<
    ProviderKind,
    (config: any, payload: EventPayload) => Promise<DispatchResult>
> = {
    slack: sendSlack,
    smtp: sendSmtp,
    discord: sendDiscord,
    telegram: sendTelegram,
    gotify: sendGotify,
    ntfy: sendNtfy,
    webhook: sendWebhook,
    nextcloud: sendNextcloud,
    teams: sendTeams,
    pushover: sendPushover,
    apprise: sendApprise,
    healthchecks: sendHealthchecks,
};

const ANSWER_LOG_LENGTH = 500;

export async function dispatchViaProvider(
    kind: ProviderKind,
    config: any,
    payload: EventPayload,
    channelId: string
): Promise<DispatchResult> {
    const handler = handlers[kind];
    if (!handler) {
        return {
            success: false,
            channelId,
            provider: kind,
            error: `Unsupported provider: ${kind}`,
        };
    }

    try {
        return await handler(config, payload);
    } catch (err: any) {
        if (err instanceof RemoteRefusal) {
            log.warn({provider: kind, channelId, answer: redactSecrets(err.answer, config).slice(0, ANSWER_LOG_LENGTH)}, err.message);
        }
        return {
            success: false,
            channelId,
            provider: kind,
            error: err.message || 'Unknown error',
        };
    }
}