import {drive_v3, google} from "googleapis";
import {GoogleDriveConfig} from "@/features/channel/components/storages/google-drive/types";
import Drive = drive_v3.Drive;
import {getServerUrl} from "@/utils/get-server-url";

export async function getGoogleDriveClient(config: GoogleDriveConfig): Promise<Drive> {
    const baseUrl = getServerUrl();

    const oauth2Client = new google.auth.OAuth2(
        config.clientId,
        config.clientSecret,
        baseUrl
    );

    oauth2Client.setCredentials({
        refresh_token: config.refreshToken
    });

    return google.drive({
        version: "v3",
        auth: oauth2Client
    });
}

export async function findFileByName(
    drive: drive_v3.Drive,
    name: string,
    folderId: string
): Promise<string | null> {
    const res = await drive.files.list({
        q: `name='${name}' and '${folderId}' in parents and trashed=false`,
        fields: "files(id)",
        pageSize: 1,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
    });

    return res.data.files?.[0]?.id ?? null;
}


async function listChildIds(client: any, parentIds: string[], name: string, foldersOnly: boolean): Promise<string[]> {
    const parents = parentIds.map((parentId) => `'${parentId}' in parents`).join(" or ");
    const folderFilter = foldersOnly ? " and mimeType='application/vnd.google-apps.folder'" : "";
    const res = await client.files.list({
        q: `(${parents}) and name='${name}'${folderFilter} and trashed=false`,
        fields: "files(id)",
        orderBy: "createdTime",
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
    });
    return (res.data.files ?? []).map((file: drive_v3.Schema$File) => file.id!);
}

export async function ensureFolderPath(client: any, path: string, rootFolderId: string): Promise<string> {
    const parts = path.split("/").filter(Boolean);
    let parentId = rootFolderId;

    for (const part of parts) {
        const [oldestFolderId] = await listChildIds(client, [parentId], part, true);
        if (oldestFolderId) {
            parentId = oldestFolderId;
        } else {
            const folder = await client.files.create({
                requestBody: {
                    name: part,
                    mimeType: "application/vnd.google-apps.folder",
                    parents: [parentId],
                },
                fields: "id",
                supportsAllDrives: true,
            });
            parentId = folder.data.id!;
        }
    }

    return parentId;
}


export async function resolveFilePath(client: any, fullPath: string, rootFolderId: string): Promise<string | null> {
    const parts = fullPath.split("/").filter(Boolean);
    const fileName = parts.pop()!;
    let parentIds = [rootFolderId];

    for (const part of parts) {
        parentIds = await listChildIds(client, parentIds, part, true);
        if (parentIds.length === 0) return null;
    }

    const [fileId] = await listChildIds(client, parentIds, fileName, false);
    return fileId ?? null;
}
