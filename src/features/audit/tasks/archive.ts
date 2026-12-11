import "server-only";
import {once} from "node:events";
import {createGzip} from "node:zlib";
import {and, asc, eq, gte, isNull} from "drizzle-orm";
import {db} from "@/db";
import {auditSeal, type AuditSeal} from "@/db/schema/18_audit-event";
import {getDatabaseBackupKey} from "@/features/agents/utils/keys.server";
import {encryptBuffer} from "@/lib/backup-crypto/stream";
import {dispatchStorage} from "@/features/storages/utils/storages.dispatch";
import {recordSystemEvent} from "@/features/audit/system";
import {hashDayFile} from "@/features/audit/tasks/seal";
import {oldestCompleteDay, withAuditLock} from "@/features/audit/tasks/lock";
import {env} from "@/env.mjs";

export const ARCHIVE_KID = "db:audit-log";

export const archiveBase = (day: string) => `audit/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}`;

async function compressedDay(day: string): Promise<{gzipped: Buffer; fileSha: string}> {
    const gzip = createGzip();
    const parts: Buffer[] = [];
    gzip.on("data", (part: Buffer) => parts.push(part));
    const ended = once(gzip, "end");
    try {
        const {fileSha} = await hashDayFile(day, async (chunk) => {
            if (!gzip.write(chunk)) await once(gzip, "drain");
        });
        gzip.end();
        await ended;
        return {gzipped: Buffer.concat(parts), fileSha};
    } finally {
        gzip.destroy();
    }
}

async function uploadDay(seal: AuditSeal, key: Buffer, channelId: string): Promise<string | null> {
    const {gzipped, fileSha} = await compressedDay(seal.day);
    if (fileSha !== seal.fileSha256) return "Day content no longer matches its seal";
    const base = archiveBase(seal.day);
    const manifest = {
        day: seal.day,
        rowCount: seal.rowCount,
        fileSha256: seal.fileSha256,
        prevChainSha256: seal.prevChainSha256,
        chainSha256: seal.chainSha256,
        kid: ARCHIVE_KID,
        dashboardVersion: env.NEXT_PUBLIC_PROJECT_VERSION ?? null,
    };
    const files: [string, Buffer, string][] = [
        [`${base}.jsonl.gz.enc`, encryptBuffer(gzipped, key, ARCHIVE_KID), "application/octet-stream"],
        [`${base}.manifest.json`, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`), "application/json"],
    ];
    for (const [path, file, contentType] of files) {
        const result = await dispatchStorage({action: "upload", data: {path, file, contentType, size: file.length}, metadata: {storageId: channelId, fileKind: "audit"}}, undefined, channelId)
            .catch((error: unknown) => ({success: false, error: error instanceof Error ? error.message : String(error)}));
        if (!result.success) return result.error ?? "Upload failed";
    }
    return null;
}

export async function uploadSealedDays(now = new Date()): Promise<void> {
    const settings = await db.query.setting.findFirst({columns: {auditStorageChannelId: true}});
    const channelId = settings?.auditStorageChannelId;
    if (!channelId) return;
    const failures = await withAuditLock("upload", async () => {
        const pending = await db.select().from(auditSeal)
            .where(and(isNull(auditSeal.uploadedAt), gte(auditSeal.day, oldestCompleteDay(now))))
            .orderBy(asc(auditSeal.day));
        if (pending.length === 0) return [];
        const key = await getDatabaseBackupKey("audit-log");
        const failed: {day: string; error: string}[] = [];
        for (const seal of pending) {
            const error = await uploadDay(seal, key, channelId);
            await db.update(auditSeal)
                .set(error
                    ? {uploadError: error, storageChannelId: channelId}
                    : {uploadError: null, storageChannelId: channelId, storagePath: `${archiveBase(seal.day)}.jsonl.gz.enc`, uploadedAt: new Date()})
                .where(eq(auditSeal.day, seal.day));
            if (error) failed.push({day: seal.day, error});
        }
        return failed;
    });
    for (const failure of failures) {
        await recordSystemEvent(9802, {outcome: "failure", target: {type: "audit", id: failure.day}, data: {error: failure.error, storageChannelId: channelId}});
    }
}
