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

const OPAQUE_UPLOAD_PATH_RE = new RegExp(`^${backupFolderName}/\\d{4}-\\d{2}-\\d{2}/[A-Za-z0-9_-][A-Za-z0-9._-]*$`);
const READABLE_UPLOAD_PATH_RE = new RegExp(
    `^${backupFolderName}/([a-z0-9_-]+)/([a-z0-9_-]+)/\\d{4}-\\d{2}-\\d{2}/[A-Za-z0-9_-][A-Za-z0-9._-]*$`,
);

export function isAllowedBackupUploadPath(filePath: string, generatedId: string) {
    if (OPAQUE_UPLOAD_PATH_RE.test(filePath)) return true;
    const match = READABLE_UPLOAD_PATH_RE.exec(filePath);
    if (!match || !generatedId) return false;
    const [, projectDir, databaseDir] = match;
    return projectDir !== "restic" && projectDir !== "sync" && databaseDir.endsWith(`-${databaseIdSuffix(generatedId)}`);
}
