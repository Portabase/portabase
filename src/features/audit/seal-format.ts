import {createHash} from "node:crypto";

export type CanonicalRow = {
    id: string;
    occurredAt: string;
    code: number;
    severity: string;
    outcome: string;
    attemptId: string | null;
    actorType: string;
    actorId: string | null;
    actorLabel: string | null;
    organizationId: string | null;
    targetType: string | null;
    targetId: string | null;
    targetLabel: string | null;
    source: string;
    ip: string | null;
    userAgent: string | null;
    data: unknown;
};

export const GENESIS_CHAIN = "0".repeat(64);

export function canonicalLine(row: CanonicalRow): string {
    const ordered: CanonicalRow = {
        id: row.id,
        occurredAt: row.occurredAt,
        code: row.code,
        severity: row.severity,
        outcome: row.outcome,
        attemptId: row.attemptId,
        actorType: row.actorType,
        actorId: row.actorId,
        actorLabel: row.actorLabel,
        organizationId: row.organizationId,
        targetType: row.targetType,
        targetId: row.targetId,
        targetLabel: row.targetLabel,
        source: row.source,
        ip: row.ip,
        userAgent: row.userAgent,
        data: row.data,
    };
    return `${JSON.stringify(ordered)}\n`;
}

export function sha256Hex(input: string | Buffer): string {
    return createHash("sha256").update(input).digest("hex");
}

export function chainHash(previousChain: string, day: string, fileSha: string): string {
    return sha256Hex(`${previousChain}\n${day}\n${fileSha}`);
}
