import type {EDbmsSchema} from "@/db/schema/types";

/**
 * Minimum agent version that supports pushing database config (create / settings).
 */
export const MIN_DATABASE_CONFIG_AGENT_VERSION = "1.19.0";

export const MIN_AGENT_VERSION_BACKUP_KEY = "1.29.0";

export const MIN_AGENT_TIMEZONE_VERSION = "1.29.2";

type Semver = { major: number; minor: number; patch: number };

function parse(version: string): Semver | null {
    const match = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
    if (!match) return null;
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3]),
    };
}

export function isVersionAtLeast(
    current: string | null | undefined,
    min: string,
): boolean {
    if (!current) return false;
    const a = parse(current);
    const b = parse(min);
    if (!a || !b) return false;

    if (a.major !== b.major) return a.major > b.major;
    if (a.minor !== b.minor) return a.minor > b.minor;
    return a.patch >= b.patch;
}

export function agentSupportsDatabaseConfig(
    version: string | null | undefined,
): boolean {
    return isVersionAtLeast(version, MIN_DATABASE_CONFIG_AGENT_VERSION);
}

/**
 * Minimum agent version that supports the `files` source type.
 */
export const MIN_FILES_AGENT_VERSION = "1.24.0";

/**
 * Minimum agent version that supports Snapshots (restic) for `files` sources.
 * Same release as `files` (P0, P1 and P2 ship together).
 */
export const MIN_RESTIC_AGENT_VERSION = "1.24.0";

export function agentSupportsRestic(
    version: string | null | undefined,
): boolean {
    return isVersionAtLeast(version, MIN_RESTIC_AGENT_VERSION);
}

export const MIN_PHYSICAL_AGENT_VERSION = "1.27.0";

export function agentSupportsPhysical(
    version: string | null | undefined,
): boolean {
    return isVersionAtLeast(version, MIN_PHYSICAL_AGENT_VERSION);
}

export const MIN_LOG_STREAM_AGENT_VERSION = "1.29.0";

export function agentSupportsLogStream(
    version: string | null | undefined,
): boolean {
    return isVersionAtLeast(version, MIN_LOG_STREAM_AGENT_VERSION);
}

export const MIN_READABLE_PATHS_AGENT_VERSION = "1.29.0";

export const MIN_DBMS_AGENT_VERSION: Partial<Record<EDbmsSchema, string>> = {
    files: MIN_FILES_AGENT_VERSION,
    db2: "1.29.0",
    supabase: "1.29.0",
};

export function agentSupportsDbms(
    version: string | null | undefined,
    dbms: EDbmsSchema,
): boolean {
    const min = MIN_DBMS_AGENT_VERSION[dbms];
    return !min || isVersionAtLeast(version, min);
}

export const MIN_POSTGRES_TLS_AGENT_VERSION = "1.29.0";

export function agentSupportsPostgresTls(
    version: string | null | undefined,
): boolean {
    return isVersionAtLeast(version, MIN_POSTGRES_TLS_AGENT_VERSION);
}

export function agentSupportsTimezone(
    version: string | null | undefined,
): boolean {
    return isVersionAtLeast(version, MIN_AGENT_TIMEZONE_VERSION);
}
