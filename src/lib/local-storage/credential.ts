import {hkdfSync} from "node:crypto";
import path from "node:path";

export const LOCAL_STORAGE_USER = "portabase";

/**
 * Credential of the local-storage servers (`/storage/restic`, `/storage/sync`):
 * hex(HKDF-SHA256(master key, salt = "", info = "portabase/local-storage/v1", 32)).
 */
export function localStorageCredential(masterKey: Buffer): {user: string; pass: string} {
    const pass = Buffer.from(
        hkdfSync("sha256", masterKey, Buffer.alloc(0), "portabase/local-storage/v1", 32),
    ).toString("hex");
    return {user: LOCAL_STORAGE_USER, pass};
}

export function localStorageRoot(privatePath: string): string {
    return path.resolve(privatePath, "uploads");
}

const STORAGE_PATH = /^\/storage\/(restic|sync)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/.*)?$/i;

export function parseStoragePath(uri: string): {kind: "restic" | "sync"; generatedId: string} | null {
    const match = STORAGE_PATH.exec(uri.split("?")[0]);
    if (!match) return null;
    for (const segment of (match[3] ?? "").split("/")) {
        let decoded: string;
        try {
            decoded = decodeURIComponent(segment);
        } catch {
            return null;
        }
        if (decoded === "." || decoded === ".." || /[/\\\0]/.test(decoded)) return null;
    }
    return {kind: match[1] as "restic" | "sync", generatedId: match[2].toLowerCase()};
}

export function staysInFolder(target: {kind: string; generatedId: string}, destination: string): boolean {
    const destinationPath = /^(?:https?:\/\/[^/?#\\]+)?(\/.*)$/i.exec(destination)?.[1];
    const destinationTarget = destinationPath ? parseStoragePath(destinationPath) : null;
    return destinationTarget?.kind === target.kind && destinationTarget.generatedId === target.generatedId;
}
