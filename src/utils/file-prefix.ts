import {env} from "@/env.mjs";
import {slugify} from "@/utils/slugify";
import {escapeRegExp} from "@/utils/text";

export function getBackupFolderName() {
    const rawFolderName = env.BACKUP_FOLDER_NAME?.trim();

    if (!rawFolderName) {
        return "backups";
    }

    const normalizedFolderName = rawFolderName.replaceAll("\\", "/");

    const isAbsolutePath =
        normalizedFolderName.startsWith("/") ||
        /^[A-Za-z]:\//.test(normalizedFolderName);

    const segments = normalizedFolderName.split("/").filter(Boolean);
    const containsTraversal = segments.some(
        (segment) => segment === "." || segment === "..",
    );

    if (
        isAbsolutePath ||
        containsTraversal ||
        normalizedFolderName.includes("\0")
    ) {
        throw new Error(
            "BACKUP_FOLDER_NAME must be a confined relative folder path without '.' or '..' segments.",
        );
    }

    return segments.join("/");
}

export const backupFolderName = escapeRegExp(getBackupFolderName());


export function getBackupExtension(path: string): string {
    const fileName = path.split("/").pop() ?? "";
    const dotIndex = fileName.indexOf(".");
    return dotIndex > 0 ? fileName.slice(dotIndex) : ".tar.gz";
}

export function projectBackupFolder(slug: string) {
    return slug === "sync" || slug === "restic" ? `project-${slug}` : slug;
}

function databaseIdSuffix(agentDatabaseId: string) {
    return slugify(agentDatabaseId).slice(0, 8);
}

export function readableBackupPrefix(database: {
    name: string;
    agentDatabaseId: string;
    project?: {slug: string} | null;
}) {
    const projectSlug = database.project ? database.project.slug.slice(0, 48).replace(/-+$/, "") || "project" : null;
    const projectDir = projectSlug ? projectBackupFolder(projectSlug) : "_unassigned";
    const namePart = slugify(database.name).slice(0, 48).replace(/-+$/, "") || "database";
    return `${projectDir}/${namePart}-${databaseIdSuffix(database.agentDatabaseId)}`;
}

const UPLOAD_FOLDER = `(?:${backupFolderName}|backups)`;
const UPLOADED_FILE = "\\d{4}-\\d{2}-\\d{2}/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.tar\\.gz(?:\\.enc)?";
const OPAQUE_UPLOAD_PATH_RE = new RegExp(`^${UPLOAD_FOLDER}/${UPLOADED_FILE}$`);
const READABLE_UPLOAD_PATH_RE = new RegExp(`^${UPLOAD_FOLDER}/([a-z0-9_-]+)/([a-z0-9_-]+)/${UPLOADED_FILE}$`);

export function isAllowedBackupUploadPath(filePath: string, generatedId: string) {
    if (OPAQUE_UPLOAD_PATH_RE.test(filePath)) return true;
    const match = READABLE_UPLOAD_PATH_RE.exec(filePath);
    if (!match || !generatedId) return false;
    const [, projectDir, databaseDir] = match;
    return projectDir !== "restic" && projectDir !== "sync" && databaseDir.endsWith(`-${databaseIdSuffix(generatedId)}`);
}

export function isReplicaPath(filePath: string, generatedId: string) {
    return [getBackupFolderName(), "backups"].some((folder) => filePath.toLowerCase() === `${folder}/sync/${generatedId}/current`.toLowerCase());
}
