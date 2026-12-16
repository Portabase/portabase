import {z} from "zod";
import {SlackChannelConfigSchema} from "@/features/channel/components/notifications/slack/slack.schema";
import {SmtpChannelConfigSchema} from "@/features/channel/components/notifications/smtp/smtp.schema";
import {DiscordChannelConfigSchema} from "@/features/channel/components/notifications/discord/discord.schema";
import {TelegramChannelConfigSchema} from "@/features/channel/components/notifications/telegram/telegram.schema";
import {GotifyChannelConfigSchema} from "@/features/channel/components/notifications/gotify/gotify.schema";
import {NtfyChannelConfigSchema} from "@/features/channel/components/notifications/ntfy/ntfy.schema";
import {WebhookChannelConfigSchema} from "@/features/channel/components/notifications/webhook/webhook.schema";
import {NextcloudChannelConfigSchema} from "@/features/channel/components/notifications/nextcloud/nextcloud.schema";
import {PushoverChannelConfigSchema} from "@/features/channel/components/notifications/pushover/pushover.schema";
import {AppriseChannelConfigSchema} from "@/features/channel/components/notifications/apprise/apprise.schema";
import {
    HealthchecksChannelConfigSchema
} from "@/features/channel/components/notifications/healthchecks/healthchecks.schema";
import {S3ChannelConfigSchema} from "@/features/channel/components/storages/s3/s3.schema";
import {GoogleDriveChannelConfigSchema} from "@/features/channel/components/storages/google-drive/google-drive.schema";
import {LocalChannelConfigSchema} from "@/features/channel/components/storages/local/local.schema";
import {TeamsChannelConfigSchema} from "@/features/channel/components/notifications/teams/teams.schema";
import {BlobChannelConfigSchema} from "@/features/channel/components/storages/az-blob/az-blob.schema";
import {
    GoogleCloudStorageChannelConfigSchema
} from "@/features/channel/components/storages/google-cloud-storage/google-cloud-storage.schema";
import {
    RcloneChannelConfigSchema
} from "@/features/channel/components/storages/rclone/rclone.schema";
import {SftpChannelConfigSchema} from "@/features/channel/components/storages/sftp/sftp.schema";
import {WebDavChannelConfigSchema} from "@/features/channel/components/storages/webdav/webdav.schema";
import {FtpChannelConfigSchema} from "@/features/channel/components/storages/ftp/ftp.schema";
import {SmbChannelConfigSchema} from "@/features/channel/components/storages/smb/smb.schema";



const BaseChannelFormSchema = z.object({
    name: z
        .string()
        .min(5, "Name must be at least 5 characters long")
        .max(40, "Name must be at most 40 characters long"),
    enabled: z.boolean().default(true),
});

const StorageBaseChannelFormSchema = BaseChannelFormSchema.extend({
    readablePaths: z.boolean().default(false),
});

export const NotificationChannelFormSchema = z.discriminatedUnion("provider", [
    BaseChannelFormSchema.extend({
        provider: z.literal("slack"),
        config: SlackChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("smtp"),
        config: SmtpChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("discord"),
        config: DiscordChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("telegram"),
        config: TelegramChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("gotify"),
        config: GotifyChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("ntfy"),
        config: NtfyChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("webhook"),
        config: WebhookChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("nextcloud"),
        config: NextcloudChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("teams"),
        config: TeamsChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("pushover"),
        config: PushoverChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("apprise"),
        config: AppriseChannelConfigSchema,
    }),
    BaseChannelFormSchema.extend({
        provider: z.literal("healthchecks"),
        config: HealthchecksChannelConfigSchema,
    }),
]);

export const StorageChannelFormSchema = z.discriminatedUnion("provider", [
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("s3"),
        config: S3ChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("google-drive"),
        config: GoogleDriveChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("blob"),
        config: BlobChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("google-cloud-storage"),
        config: GoogleCloudStorageChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("rclone"),
        config: RcloneChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("sftp"),
        config: SftpChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({provider: z.literal("ftp"), config: FtpChannelConfigSchema}),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("webdav"),
        config: WebDavChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("smb"),
        config: SmbChannelConfigSchema,
    }),
    StorageBaseChannelFormSchema.extend({
        provider: z.literal("local"),
        config: LocalChannelConfigSchema
    })
]);


export type NotificationChannelFormType = z.infer<typeof NotificationChannelFormSchema>;
export type StorageChannelFormType = z.infer<typeof StorageChannelFormSchema>;
