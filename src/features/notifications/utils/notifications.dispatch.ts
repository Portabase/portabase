import "server-only";
import {eq} from "drizzle-orm";
import {dispatchViaProvider} from "@/features/channel/components/notifications";
import type {EventPayload, DispatchResult} from "@/features/notifications/types";
import * as drizzleDb from "@/db";
import {db} from "@/db";
import {recordAudit} from "@/features/audit/record";
import {SYSTEM_ACTOR} from "@/features/audit/system";
import {NotificationChannel} from "@/db/schema/09_notification-channel";
import {NotificationChannelFormType} from "@/features/channel/schemas/channel-form.schema";
import {Json} from "drizzle-zod";

export async function dispatchNotification(
    payload: EventPayload,
    policyId?: string,
    channelId?: string,
    organizationId?: string,
    channelData?: NotificationChannelFormType
): Promise<DispatchResult> {
    try {
        let channel: NotificationChannel | null = null;

        if (policyId) {
            const policyDb = await db.query.alertPolicy.findFirst({
                where: eq(drizzleDb.schemas.alertPolicy.id, policyId),
                with: {
                    notificationChannel: true,
                    project: {columns: {organizationId: true}},
                    database: {columns: {}, with: {project: {columns: {organizationId: true}}}},
                },
            });

            if (!policyDb || !policyDb.notificationChannel) {
                return {
                    success: false,
                    channelId: "",
                    provider: null,
                    error: "Policy or associated channel not found",
                };
            }

            if (!policyDb.enabled || !policyDb.notificationChannel.enabled) {
                return {
                    success: false,
                    channelId: policyDb.notificationChannel.id,
                    provider: policyDb.notificationChannel.provider as any,
                    error: "Policy or channel is disabled",
                };
            }

            channel = {
                ...policyDb.notificationChannel,
                config: policyDb.notificationChannel.config as Json,
            };
            organizationId ??= policyDb.project?.organizationId ?? policyDb.database?.project?.organizationId ?? undefined;
        }

        if (channelId) {
            const fetchedChannel = await db.query.notificationChannel.findFirst({
                where: eq(drizzleDb.schemas.notificationChannel.id, channelId),
            });

            if (!fetchedChannel) {
                return {
                    success: false,
                    channelId: channelId,
                    provider: null,
                    error: "Channel not found",
                };
            }

            channel = {
                ...fetchedChannel,
                config: fetchedChannel.config as Json,
            };
        }

        if (channelData) {
            channel = {...channelData, config: channelData.config as Json};
        }

        if (!channel) {
            return {
                success: false,
                channelId: channelId || "",
                provider: null,
                error: "No valid channel to dispatch notification",
            };
        }


        if (!channel.enabled) {
            return {
                success: false,
                channelId: channelId || "",
                provider: null,
                error: "Channel not active",
            };
        }

        const result = await dispatchViaProvider(
            channel.provider,
            channel.config,
            {...payload, timestamp: payload.timestamp || new Date()},
            channel.id
        );

        if (!channelData) {
            await recordAudit({
                code: result.success ? 8501 : 8502,
                severity: payload.level,
                outcome: result.success ? "success" : "failure",
                actor: SYSTEM_ACTOR,
                context: {source: "system"},
                organizationId: organizationId ?? null,
                target: {type: "notification_channel", id: channel.id, label: channel.name},
                data: {
                    notification: {
                        event: payload.event ?? null,
                        provider: channel.provider,
                        providerName: channel.name,
                        title: payload.title,
                        message: payload.message,
                        payload: payload.data ?? null,
                        providerResponse: result.response ?? null,
                        policyId: policyId ?? null,
                    },
                    ...(result.success ? {} : {error: result.error ?? null}),
                },
            });
        }

        return {...result, channelId: channel.id ?? ""};

    } catch (err: any) {
        return {
            success: false,
            channelId: channelId || "",
            provider: null,
            error: err?.message || "Unexpected error during dispatch",
        };
    }
}
