import "server-only";
import {and, eq, lt, ne} from "drizzle-orm";
import {unionAll} from "drizzle-orm/pg-core";
import {db, schemas} from "@/db";
import {type BackupEngine, isReplica} from "@/features/database/utils/backup-method";
import {isSnapshotId} from "@/lib/restic/repo";
import {getBackupFolderName, isAllowedBackupUploadPath, isReplicaPath} from "@/utils/file-prefix";

const {backup, backupStorage, logArchive, logArchiveStorage} = schemas;

const REPOSITORY_OR_REPLICA = /(^|\/)(restic|sync)\/[0-9a-f-]{36}(\/|$)/i;
const OTHER_FOLDERS = ["images", "tmp"].filter((folder) => folder !== getBackupFolderName());

export const FOREIGN_FILE = "This file does not belong to this source.";

type StoredFile = {databaseId: string; path: string; createdAt?: Date};

async function isRecordedByAnotherSource({databaseId, path, createdAt}: StoredFile): Promise<boolean> {
    const [recorded] = await unionAll(
        db.select({id: backupStorage.id})
            .from(backupStorage)
            .innerJoin(backup, eq(backup.id, backupStorage.backupId))
            .where(and(eq(backupStorage.path, path), ne(backup.databaseId, databaseId), createdAt && lt(backupStorage.createdAt, createdAt))),
        db.select({id: logArchiveStorage.id})
            .from(logArchiveStorage)
            .innerJoin(logArchive, eq(logArchive.id, logArchiveStorage.logArchiveId))
            .where(and(eq(logArchiveStorage.path, path), ne(logArchive.databaseId, databaseId), createdAt && lt(logArchiveStorage.createdAt, createdAt))),
    ).limit(1);
    return recorded !== undefined;
}

export async function acceptsReportedPath(source: {id: string; agentDatabaseId: string | null}, engine: BackupEngine, path: unknown): Promise<boolean> {
    if (typeof path !== "string" || !source.agentDatabaseId) return false;
    if (engine === "restic") return isSnapshotId(path);
    if (isReplica(engine)) return isReplicaPath(path, source.agentDatabaseId);
    return isAllowedBackupUploadPath(path, source.agentDatabaseId) && !await isRecordedByAnotherSource({databaseId: source.id, path});
}

export async function ownsStoredFile(file: Required<StoredFile>): Promise<boolean> {
    const segments = file.path.split("/");
    if (segments.some((segment) => ["", ".", ".."].includes(segment)) || OTHER_FOLDERS.includes(segments[0])) return false;
    if (REPOSITORY_OR_REPLICA.test(file.path) || file.path.endsWith(".meta")) return false;
    return !await isRecordedByAnotherSource(file);
}

export async function ownsBackupFile(copy: {backupId: string; path: string | null; createdAt: Date}): Promise<boolean> {
    if (!copy.path) return false;
    const [owner] = await db.select({databaseId: backup.databaseId}).from(backup).where(eq(backup.id, copy.backupId));
    return owner !== undefined && ownsStoredFile({databaseId: owner.databaseId, path: copy.path, createdAt: copy.createdAt});
}
