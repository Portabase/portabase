import "server-only";
import * as drizzleDb from "@/db";
import {db} from "@/db";
import {eq} from "drizzle-orm";
import {getBackupFolderName, readableBackupPrefix} from "@/utils/file-prefix";
import {resolveStoragePolicies} from "@/features/database/utils/policy-resolution";
import {DatabaseWith} from "@/db/schema/07_database";

export type PingDatabaseStorageChannels = {
    id: string;
    config: any
    provider: string
    folderName: string
    pathPrefix?: string
}

export async function getDatabaseStorageChannels(databaseId: string): Promise<PingDatabaseStorageChannels[]> {

    const database = await db.query.database.findFirst({
        where: eq(drizzleDb.schemas.database.id, databaseId),
        with: {
            project: {with: {storagePolicies: true}},
            retentionPolicy: true,
            alertPolicies: true,
            storagePolicies: true
        }
    });

    if (!database) {
        return []
    }

    const folderName = getBackupFolderName();

    const readablePrefix = database.agentDatabaseId
        ? readableBackupPrefix({...database, agentDatabaseId: database.agentDatabaseId})
        : null;
    const prefixFor = (channel: {readablePaths: boolean}) =>
        readablePrefix && channel.readablePaths ? {pathPrefix: readablePrefix} : {};

    const settings = await db.query.setting.findFirst({
        where: eq(drizzleDb.schemas.setting.name, "system"),
        with: {storageChannel: true},
    });

    const defaultStorageChannel: PingDatabaseStorageChannels[] = settings?.storageChannel
        ? [{
            id: settings.storageChannel.id,
            provider: settings.storageChannel.provider,
            config: settings.storageChannel.config,
            folderName,
            ...prefixFor(settings.storageChannel),
        }]
        : [];


    const enabledDatabaseStorageChannels = await Promise.all(
        resolveStoragePolicies(database as DatabaseWith)
            .filter(p => p.enabled)
            .map(async policy => {
                const storageChannel = await db.query.storageChannel.findFirst({
                    where: eq(drizzleDb.schemas.storageChannel.id, policy.storageChannelId),
                });

                if (!storageChannel) return null;

                return {
                    id: storageChannel.id,
                    config: storageChannel.config,
                    provider: storageChannel.provider,
                    folderName,
                    ...prefixFor(storageChannel),
                } as PingDatabaseStorageChannels;
            })
    );

    const filteredChannels: PingDatabaseStorageChannels[] = enabledDatabaseStorageChannels.filter(
        (c): c is PingDatabaseStorageChannels => c !== null
    );

    return filteredChannels.length > 0 ? filteredChannels : defaultStorageChannel;
}
