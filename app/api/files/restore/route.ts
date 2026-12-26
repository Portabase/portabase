import path from "node:path";
import {pipeline, Readable} from "node:stream";
import {NextResponse} from "next/server";
import {env} from "@/env.mjs";
import {resolveKeyRef} from "@/features/agents/utils/keys.server";
import {verifyBackupToken} from "@/features/storages/utils/backup-url";
import {dispatchStorage} from "@/features/storages/utils/storages.dispatch";
import {reencryptStream} from "@/lib/backup-crypto/stream";
import {logger} from "@/lib/logger";
import {parseEncryptionKey} from "@/utils/status-crypto";

const log = logger.child({module: "api/files/restore"});

export async function GET(request: Request) {
    const {searchParams} = new URL(request.url);
    const storageId = searchParams.get("storageId");
    const filePath = searchParams.get("path");
    const recipient = searchParams.get("key");
    if (!storageId || !filePath || !recipient) {
        return NextResponse.json({error: "Missing search params"}, {status: 400});
    }

    const check = verifyBackupToken(storageId, filePath, searchParams.get("expires"), searchParams.get("token"), env.PROJECT_SECRET, recipient);
    const recipientRef = parseEncryptionKey(recipient);
    if (!check.ok || recipientRef.type !== "agent") {
        return NextResponse.json({error: "Invalid signed link"}, {status: 403});
    }

    const source = await dispatchStorage({action: "get", data: {path: filePath}, metadata: {storageId, fileKind: "backups"}}, undefined, storageId);
    if (!source.success || !(source.file instanceof Readable)) {
        log.error({storageId, path: filePath, error: source.error}, "Backup to restore unreadable");
        return NextResponse.json({error: "Backup file unavailable"}, {status: 502});
    }

    const reencrypted = pipeline(
        source.file,
        reencryptStream(await resolveKeyRef({type: "master"}), await resolveKeyRef(recipientRef), null, {sameSize: true}),
        (error) => {
            if (error) log.error({storageId, path: filePath, error}, "Backup to restore not sent completely");
        },
    );

    return new NextResponse(Readable.toWeb(reencrypted) as ReadableStream, {
        headers: {
            "Content-Disposition": `attachment; filename="${path.basename(filePath)}"`,
            "Content-Type": "application/octet-stream",
        },
    });
}
