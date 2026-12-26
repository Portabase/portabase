import "server-only";
import {and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql} from "drizzle-orm";
import {z} from "zod";
import {db, type Transaction} from "@/db";
import * as drizzleDb from "@/db";
import {withUpdatedAt} from "@/db/utils";
import {acceptsReportedPath} from "@/features/database/services/stored-file.service";
import {isUUID} from "@/utils/text";
import {uploadEncryptionKey} from "@/utils/status-crypto";
import {
    ceilToSecond,
    decideBatch,
    nearestRestorable,
    restorableStretches,
    restorableUntil,
    selectForTarget,
    sourceRestorableUntil,
    type LogArchiveCopy,
    type LogArchiveNode,
    type LogBase,
} from "@/features/database/utils/log-window";
import {missingLinkOnChannel} from "@/features/database/utils/physical-chain";
import {loadChain} from "@/features/database/services/physical-chain.service";
import {effectiveBackupCron, resolveEncryptionSource} from "@/features/database/utils/policy-resolution";
import {getDatabaseStorageChannels} from "@/features/agents/utils/status/storage-channels.helpers";
import {hasLogArchives} from "@/lib/tasks/database/log-retention";
import type {PostgresqlClusterOptions} from "@/features/database/schemas/database-config.schema";

const positionSchema = z.string().regex(/^\d{1,39}$/);

export const declareBodySchema = z.object({
    generatedId: z.string().min(1),
    lineage: z.string().min(1).max(256),
    startPosition: positionSchema,
    endPosition: positionSchema,
    coveredUntil: z.iso.datetime({offset: true}),
    lastCommitAt: z.iso.datetime({offset: true}).nullable(),
    gap: z.boolean(),
    tailHash: z.string().regex(/^[0-9a-f]{64}$/).nullish(),
    meta: z.record(z.string(), z.unknown()).refine((meta) => Buffer.byteLength(JSON.stringify(meta)) <= 4096),
}).refine((body) => BigInt(body.startPosition) < BigInt(body.endPosition));

export const logBaseSchema = z.object({
    lineage: z.string().min(1).max(256),
    startPosition: positionSchema,
    endPosition: positionSchema,
    consistentAt: z.iso.datetime({offset: true}),
}).refine((logBase) => BigInt(logBase.startPosition) < BigInt(logBase.endPosition));

export const copyBodySchema = z.object({
    generatedId: z.string().min(1),
    copyId: z.string().min(1),
    status: z.enum(["success", "failed"]),
    path: z.string().min(1),
    size: z.number().int().nonnegative(),
    encryptionKey: z.string().optional(),
});

export const finishBodySchema = z.object({
    generatedId: z.string().min(1),
    status: z.enum(["success", "failed"]),
});

export type DeclareBody = z.infer<typeof declareBodySchema>;
export type CopyBody = z.infer<typeof copyBodySchema>;
type DatabaseRef = { id: string; agentDatabaseId: string | null };
type Cursor = { position: string; lineage: string; coveredUntil?: string; tailHash?: string } | null;

const {logStream, logArchive, logArchiveStorage} = drizzleDb.schemas;

const cursorOf = (stream: typeof logStream.$inferSelect | undefined): Cursor =>
    stream?.cursorPosition != null && stream.cursorLineage != null
        ? {
            position: stream.cursorPosition,
            lineage: stream.cursorLineage,
            ...(stream.cursorCoveredUntil && {coveredUntil: stream.cursorCoveredUntil.toISOString()}),
            ...(stream.cursorTailHash && {tailHash: stream.cursorTailHash}),
        }
        : null;

export async function declareArchive(database: DatabaseRef, body: DeclareBody) {
    const channels = await getDatabaseStorageChannels(database.id);
    return db.transaction(async (tx) => {
        const [stream] = await tx.select().from(logStream).where(eq(logStream.databaseId, database.id)).for("update");
        if (!stream) return {kind: "notEnabled" as const};
        const cursor = cursorOf(stream);
        const decision = decideBatch(
            cursor ? {position: BigInt(cursor.position), lineage: cursor.lineage} : null,
            {lineage: body.lineage, startPosition: BigInt(body.startPosition), gap: body.gap},
        );
        if (!decision.accept) return {kind: "conflict" as const, cursor};
        const [pending] = await tx.select().from(logArchive).where(and(
            eq(logArchive.databaseId, database.id),
            isNull(logArchive.deletedAt),
            eq(logArchive.status, "pending"),
            eq(logArchive.lineage, body.lineage),
            eq(logArchive.epoch, stream.epoch),
            eq(logArchive.startPosition, body.startPosition),
            eq(logArchive.endPosition, body.endPosition),
        ));
        const [archive] = pending ? [pending] : await tx.insert(logArchive).values({
            databaseId: database.id,
            lineage: body.lineage,
            epoch: stream.epoch,
            startPosition: body.startPosition,
            endPosition: body.endPosition,
            coveredUntil: new Date(body.coveredUntil),
            lastCommitAt: body.lastCommitAt ? new Date(body.lastCommitAt) : null,
            gapBefore: decision.gap,
            tailHash: body.tailHash ?? null,
            meta: body.meta,
        }).returning();
        const existingCopies = pending ? await tx.select().from(logArchiveStorage).where(eq(logArchiveStorage.logArchiveId, pending.id)) : [];
        const missingChannels = channels.filter((channel) => !existingCopies.some((copy) => copy.storageChannelId === channel.id));
        const addedCopies = missingChannels.length === 0 ? [] : await tx.insert(logArchiveStorage)
            .values(missingChannels.map((channel) => ({logArchiveId: archive.id, storageChannelId: channel.id})))
            .returning();
        return {
            kind: "declared" as const,
            archiveId: archive.id,
            copies: [...existingCopies, ...addedCopies].map((copy) => ({storageChannelId: copy.storageChannelId, copyId: copy.id})),
        };
    });
}

export async function recordCopy(
    database: DatabaseRef,
    archiveId: string,
    body: CopyBody,
    agent: { id: string; keyGeneration: number },
): Promise<"ok" | "not_found" | "conflict" | "path_refused"> {
    if (!isUUID(archiveId) || !isUUID(body.copyId)) return "not_found";
    if (body.status === "success" && !await acceptsReportedPath(database, "physical", body.path)) return "path_refused";
    return db.transaction(async (tx) => {
        const [archive] = await tx.select({status: logArchive.status}).from(logArchive)
            .where(and(eq(logArchive.id, archiveId), eq(logArchive.databaseId, database.id)))
            .for("share");
        if (!archive) return "not_found";
        if (archive.status !== "pending") return "conflict";
        const copyScope = and(eq(logArchiveStorage.id, body.copyId), eq(logArchiveStorage.logArchiveId, archiveId));
        const [updated] = await tx.update(logArchiveStorage)
            .set(withUpdatedAt({
                status: body.status,
                path: body.status === "success" ? body.path : "",
                size: body.size,
                encryptionKey: uploadEncryptionKey(body.path, body.encryptionKey, body.generatedId, agent),
            }))
            .where(and(copyScope, eq(logArchiveStorage.status, "pending")))
            .returning();
        if (updated) return "ok";
        const [current] = await tx.select().from(logArchiveStorage).where(copyScope);
        if (!current) return "not_found";
        return current.status === body.status ? "ok" : "conflict";
    });
}

async function declaredAfterCursor(tx: Transaction, databaseId: string, epoch: string, cursor: NonNullable<Cursor>, createdAt: Date) {
    const [cursorArchive] = await tx.select({createdAt: logArchive.createdAt}).from(logArchive).where(and(
        eq(logArchive.databaseId, databaseId),
        eq(logArchive.epoch, epoch),
        isNull(logArchive.deletedAt),
        eq(logArchive.status, "success"),
        eq(logArchive.lineage, cursor.lineage),
        eq(logArchive.endPosition, cursor.position),
    )).orderBy(desc(logArchive.createdAt)).limit(1);
    return !cursorArchive || createdAt > cursorArchive.createdAt;
}

export async function finishArchive(database: DatabaseRef, archiveId: string, status: "success" | "failed") {
    if (!isUUID(archiveId)) return null;
    return db.transaction(async (tx) => {
        const [stream] = await tx.select().from(logStream).where(eq(logStream.databaseId, database.id)).for("update");
        const [archive] = await tx.select().from(logArchive)
            .where(and(eq(logArchive.id, archiveId), eq(logArchive.databaseId, database.id)))
            .for("update");
        if (!archive) return null;
        if (!stream) {
            if (archive.status === "pending") {
                await tx.update(logArchive).set(withUpdatedAt({status: "failed"})).where(eq(logArchive.id, archive.id));
            }
            return {kind: "notEnabled" as const};
        }
        const cursor = cursorOf(stream);
        if (archive.status !== "pending") return {kind: "finished" as const, accepted: archive.status === "success", cursor};
        const copies = await tx.select().from(logArchiveStorage).where(eq(logArchiveStorage.logArchiveId, archive.id));
        const decision = decideBatch(
            cursor ? {position: BigInt(cursor.position), lineage: cursor.lineage} : null,
            {lineage: archive.lineage, startPosition: BigInt(archive.startPosition), gap: archive.gapBefore},
        );
        const follows = archive.epoch === stream.epoch && decision.accept && (!decision.newLineage || cursor === null || await declaredAfterCursor(tx, database.id, stream.epoch, cursor, archive.createdAt));
        const accepted = follows && status === "success" && copies.some((copy) => copy.status === "success");
        await tx.update(logArchive)
            .set(withUpdatedAt({status: accepted ? "success" : "failed", size: copies.find((copy) => copy.status === "success")?.size ?? null}))
            .where(eq(logArchive.id, archive.id));
        if (!accepted) return {kind: "finished" as const, accepted: false, cursor};
        const [updatedStream] = await tx.update(logStream)
            .set(withUpdatedAt({
                cursorPosition: archive.endPosition,
                cursorLineage: archive.lineage,
                cursorCoveredUntil: archive.coveredUntil,
                cursorTailHash: archive.tailHash,
                lastShippedAt: new Date(),
            }))
            .where(eq(logStream.databaseId, database.id))
            .returning();
        return {kind: "finished" as const, accepted: true, cursor: cursorOf(updatedStream)};
    });
}

export async function liveLogCopy(copyId: string, databaseId: string) {
    if (!isUUID(copyId)) return null;
    const [row] = await db.select({copy: logArchiveStorage})
        .from(logArchiveStorage)
        .innerJoin(logArchive, eq(logArchive.id, logArchiveStorage.logArchiveId))
        .where(and(eq(logArchiveStorage.id, copyId), eq(logArchiveStorage.status, "pending"), eq(logArchive.databaseId, databaseId)));
    return row?.copy ?? null;
}

const {backup, backupManifest} = drizzleDb.schemas;

type WindowScope = { backupId: string; logEndPosition: string | null };

export async function loadLogWindow(databaseId: string, scope?: WindowScope) {
    const chain = await loadChain(databaseId);
    const manifestRows = await db
        .select({backupId: backup.id, manifest: backupManifest})
        .from(backupManifest)
        .innerJoin(backup, eq(backup.id, backupManifest.backupId))
        .where(and(
            eq(backup.databaseId, databaseId),
            eq(backup.status, "success"),
            isNull(backup.deletedAt),
            ...(scope ? [eq(backup.id, scope.backupId)] : []),
        ));
    const bases: LogBase[] = manifestRows.flatMap(({backupId, manifest}) =>
        manifest.lineage && manifest.startPosition !== null && manifest.endPosition !== null && manifest.consistentAt
            ? [{
                backupId,
                lineage: manifest.lineage,
                epoch: manifest.logEpoch,
                startPosition: BigInt(manifest.startPosition),
                endPosition: BigInt(manifest.endPosition),
                consistentAt: manifest.consistentAt,
            }]
            : [],
    );
    const scopeBase = scope ? manifestRows[0]?.manifest : undefined;
    const archiveScope = scope
        ? scopeBase?.lineage && scopeBase.logEpoch && scopeBase.endPosition !== null
            ? [
                eq(logArchive.lineage, scopeBase.lineage),
                eq(logArchive.epoch, scopeBase.logEpoch),
                gt(logArchive.endPosition, scopeBase.endPosition),
                ...(scope.logEndPosition !== null ? [lte(logArchive.startPosition, scope.logEndPosition)] : []),
            ]
            : [sql`false`]
        : [];
    const archiveRows = await db.select().from(logArchive).where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt), ...archiveScope));
    const archives: LogArchiveNode[] = archiveRows.flatMap((row) =>
        row.coveredUntil
            ? [{
                id: row.id,
                lineage: row.lineage,
                epoch: row.epoch,
                startPosition: BigInt(row.startPosition),
                endPosition: BigInt(row.endPosition),
                coveredUntil: row.coveredUntil,
                lastCommitAt: row.lastCommitAt,
                status: row.status,
                deletedAt: row.deletedAt,
                size: row.size,
            }]
            : [],
    );
    const copyRows = await db
        .select({copy: logArchiveStorage})
        .from(logArchiveStorage)
        .innerJoin(logArchive, eq(logArchive.id, logArchiveStorage.logArchiveId))
        .where(and(eq(logArchive.databaseId, databaseId), isNull(logArchive.deletedAt), isNull(logArchiveStorage.deletedAt), ...archiveScope))
        .then((rows) => rows.map((row) => row.copy));
    const copies: LogArchiveCopy[] = copyRows.map((row) => ({
        logArchiveId: row.logArchiveId,
        storageChannelId: row.storageChannelId,
        status: row.status,
        presence: row.presence,
        deletedAt: row.deletedAt,
    }));
    return {bases, archives, copies, copyRows, chain};
}

export type LogWindow = Awaited<ReturnType<typeof loadLogWindow>>;

export const basesOnChannel = (logWindow: LogWindow, channelId: string) =>
    logWindow.bases.filter((base) => missingLinkOnChannel(logWindow.chain.nodes, logWindow.chain.storages, base.backupId, channelId) === null);

export async function channelStretches(databaseId: string, loadedWindow?: LogWindow) {
    const logWindow = loadedWindow ?? await loadLogWindow(databaseId);
    const policyIds = new Set((await getDatabaseStorageChannels(databaseId)).map((channel) => channel.id));
    const holdingIds = [
        ...logWindow.chain.storages.filter((storage) => storage.status === "success" && storage.deletedAt === null).map((storage) => storage.storageChannelId),
        ...logWindow.copies.filter((copy) => copy.status === "success" && copy.deletedAt === null).map((copy) => copy.storageChannelId),
    ];
    const channels = [...new Set([...policyIds, ...holdingIds])].map((channelId) => ({
        channelId,
        inPolicy: policyIds.has(channelId),
        stretches: restorableStretches(basesOnChannel(logWindow, channelId), logWindow.archives, logWindow.copies, channelId),
    }));
    return new Map(channels
        .filter((channel) => channel.inPolicy || channel.stretches.length > 0)
        .map(({channelId, inPolicy, stretches}) => [channelId, {inPolicy, stretches}]));
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SHIP_SECONDS = 60;

const replayBytesOf = (archives: LogArchiveNode[]) => archives.reduce((total, archive) => total + (archive.size ?? 0), 0);

export async function loadWalUsage(databaseId: string, now = new Date()) {
    const dayStart = new Date(now.getTime() - DAY_MS).toISOString();
    const rows = await db
        .select({
            channelId: logArchiveStorage.storageChannelId,
            totalBytes: sql<string>`sum(${logArchiveStorage.size})`,
        })
        .from(logArchiveStorage)
        .innerJoin(logArchive, eq(logArchive.id, logArchiveStorage.logArchiveId))
        .where(and(
            eq(logArchive.databaseId, databaseId),
            eq(logArchiveStorage.status, "success"),
            isNotNull(logArchiveStorage.size),
            isNull(logArchiveStorage.deletedAt),
            isNull(logArchive.deletedAt),
        ))
        .groupBy(logArchiveStorage.storageChannelId);
    const [oneCopy] = await db
        .select({
            totalBytes: sql<string>`coalesce(sum(${logArchive.size}), 0)`,
            lastDayBytes: sql<string>`coalesce(sum(${logArchive.size}) filter (where ${logArchive.createdAt} > ${dayStart}::timestamptz), 0)`,
        })
        .from(logArchive)
        .where(and(
            eq(logArchive.databaseId, databaseId),
            eq(logArchive.status, "success"),
            isNotNull(logArchive.size),
            isNull(logArchive.deletedAt),
        ));
    return {
        byChannel: new Map(rows.map((row) => [row.channelId, Number(row.totalBytes)])),
        oneCopyBytes: Number(oneCopy?.totalBytes ?? 0),
        oneCopyLastDayBytes: Number(oneCopy?.lastDayBytes ?? 0),
    };
}

function baseScheduled(source: {backupPolicy: string | null; backupPaused: boolean; methodConflict: string | null; backupEngine: string; projectBackupPolicy: string | null; agentVersion: string | null; fullBackupCron: string | null} | undefined): boolean {
    if (!source) return false;
    const {state} = effectiveBackupCron({...source, project: {backupPolicy: source.projectBackupPolicy}}, source.agentVersion);
    return state === "active" || (state !== "paused" && Boolean(source.fullBackupCron?.trim()));
}

export async function loadPitrStatus(databaseId: string) {
    const [stream] = await db
        .select({
            state: logStream.state,
            lastShippedAt: logStream.lastShippedAt,
            lastError: logStream.lastError,
            lastErrorAt: logStream.lastErrorAt,
            gap: logStream.gap,
            health: logStream.health,
            sourceAlertAt: logStream.sourceAlertAt,
        })
        .from(logStream)
        .where(eq(logStream.databaseId, databaseId));
    if (!stream && !(await hasLogArchives(databaseId))) return null;
    const logWindow = await loadLogWindow(databaseId);
    const [stretchesByChannel, usage, [source], [retention]] = await Promise.all([
        channelStretches(databaseId, logWindow),
        loadWalUsage(databaseId),
        db
            .select({
                backupPolicy: drizzleDb.schemas.database.backupPolicy,
                backupPaused: drizzleDb.schemas.database.backupPaused,
                methodConflict: drizzleDb.schemas.database.methodConflict,
                backupEngine: drizzleDb.schemas.database.backupEngine,
                projectBackupPolicy: drizzleDb.schemas.project.backupPolicy,
                agentVersion: drizzleDb.schemas.agent.version,
                fullBackupCron: drizzleDb.schemas.database.fullBackupCron,
                config: drizzleDb.schemas.database.config,
            })
            .from(drizzleDb.schemas.database)
            .leftJoin(drizzleDb.schemas.project, eq(drizzleDb.schemas.project.id, drizzleDb.schemas.database.projectId))
            .leftJoin(drizzleDb.schemas.agent, eq(drizzleDb.schemas.agent.id, drizzleDb.schemas.database.agentId))
            .where(eq(drizzleDb.schemas.database.id, databaseId)),
        db
            .select({id: drizzleDb.schemas.retentionPolicy.id})
            .from(drizzleDb.schemas.retentionPolicy)
            .innerJoin(drizzleDb.schemas.database, eq(drizzleDb.schemas.database.id, databaseId))
            .where(and(
                isNull(drizzleDb.schemas.retentionPolicy.deletedAt),
                or(
                    eq(drizzleDb.schemas.retentionPolicy.databaseId, databaseId),
                    eq(drizzleDb.schemas.retentionPolicy.projectId, drizzleDb.schemas.database.projectId),
                ),
            ))
            .limit(1),
    ]);
    const channelRows = stretchesByChannel.size === 0
        ? []
        : await db
            .select({id: drizzleDb.schemas.storageChannel.id, name: drizzleDb.schemas.storageChannel.name})
            .from(drizzleDb.schemas.storageChannel)
            .where(inArray(drizzleDb.schemas.storageChannel.id, [...stretchesByChannel.keys()]));
    const channels = channelRows.map((channelRow) => {
        const stretches = stretchesByChannel.get(channelRow.id)?.stretches ?? [];
        return {
            id: channelRow.id,
            name: channelRow.name,
            inPolicy: stretchesByChannel.get(channelRow.id)?.inPolicy ?? false,
            stretches: stretches.map((stretch) => ({from: stretch.from.toISOString(), to: stretch.to.toISOString()})),
            restorableUntil: restorableUntil(stretches)?.toISOString() ?? null,
            walBytes: usage.byChannel.get(channelRow.id) ?? 0,
        };
    }).sort((first, second) => Number(second.inPolicy) - Number(first.inPolicy) || first.name.localeCompare(second.name));
    const latestUntil = sourceRestorableUntil(channels);
    const replayChannel = channels.find((channel) => latestUntil !== null && channel.restorableUntil === latestUntil);
    const lastCommitAt = logWindow.archives.reduce<Date | null>(
        (latest, archive) =>
            archive.status === "success" && archive.lastCommitAt && (latest === null || archive.lastCommitAt > latest) ? archive.lastCommitAt : latest,
        null,
    );
    const shipSeconds = (source?.config?.options as PostgresqlClusterOptions | undefined)?.log_ship_seconds ?? DEFAULT_SHIP_SECONDS;
    const replaySelection = replayChannel
        ? selectForTarget(basesOnChannel(logWindow, replayChannel.id), logWindow.archives, logWindow.copies, replayChannel.id, null)
        : null;
    return {
        state: stream ? stream.state : ("off" as const),
        lastShippedAt: stream?.lastShippedAt?.toISOString() ?? null,
        lastError: stream?.lastError ?? null,
        lastErrorAt: stream?.lastErrorAt?.toISOString() ?? null,
        gap: stream?.gap ?? null,
        channels,
        bases: logWindow.bases
            .filter((base) => {
                const target = ceilToSecond(base.consistentAt);
                return [...stretchesByChannel.values()].some(({stretches}) => stretches.some((stretch) => stretch.from <= target && target <= stretch.to));
            })
            .map((base) => ({backupId: base.backupId, consistentAt: base.consistentAt.toISOString()})),
        walBytes: usage.oneCopyBytes,
        walBytesLastDay: usage.oneCopyLastDayBytes,
        replayBytes: replaySelection ? replayBytesOf(replaySelection.archives) : 0,
        baseScheduled: baseScheduled(source),
        retentionSet: retention !== undefined,
        health: stream?.health ?? null,
        sourceAlertAt: stream?.sourceAlertAt?.toISOString() ?? null,
        lastCommitAt: lastCommitAt?.toISOString() ?? null,
        shipSeconds,
    };
}

export type PitrStatus = NonNullable<Awaited<ReturnType<typeof loadPitrStatus>>>;

type PointInTimeSelection = { selection: NonNullable<ReturnType<typeof selectForTarget>> } | { refusal: string };
export type PointInTimePreview = { baseConsistentAt: string; replayBytes: number } | { refusal: string };

export async function selectPointInTime(databaseId: string, channelId: string, targetAt: Date | null): Promise<PointInTimeSelection> {
    const logWindow = await loadLogWindow(databaseId);
    const bases = basesOnChannel(logWindow, channelId);
    const selection = selectForTarget(bases, logWindow.archives, logWindow.copies, channelId, targetAt);
    if (selection) return {selection};
    if (targetAt === null) return {refusal: "No point in time can be restored from this storage."};
    const nearest = nearestRestorable(restorableStretches(bases, logWindow.archives, logWindow.copies, channelId), targetAt);
    const alternatives = [nearest.before && `latest before: ${nearest.before.toISOString()}`, nearest.after && `earliest after: ${nearest.after.toISOString()}`]
        .filter(Boolean)
        .join(", ");
    return {refusal: `${targetAt.toISOString()} cannot be restored from this storage${alternatives ? ` (${alternatives})` : ""}.`};
}

export async function previewPointInTime(databaseId: string, channelId: string, targetAt: Date | null): Promise<PointInTimePreview> {
    const outcome = await selectPointInTime(databaseId, channelId, targetAt);
    if ("refusal" in outcome) return {refusal: outcome.refusal};
    return {
        baseConsistentAt: outcome.selection.base.consistentAt.toISOString(),
        replayBytes: replayBytesOf(outcome.selection.archives),
    };
}

export async function selectionForRestoration(
    restoration: { databaseId: string | null; backupId: string; logTargetAt: Date | null; logEndPosition: string | null },
    channelId: string,
) {
    if (!restoration.databaseId) return null;
    const logWindow = await loadLogWindow(restoration.databaseId, {backupId: restoration.backupId, logEndPosition: restoration.logEndPosition});
    const bases = basesOnChannel(logWindow, channelId).filter((base) => base.backupId === restoration.backupId);
    const selection = selectForTarget(bases, logWindow.archives, logWindow.copies, channelId, restoration.logTargetAt);
    if (!selection) return selection;
    if (restoration.logEndPosition === null) return {...selection, copyRows: logWindow.copyRows};
    const endCap = BigInt(restoration.logEndPosition);
    return {...selection, copyRows: logWindow.copyRows, archives: selection.archives.filter((archive) => archive.endPosition <= endCap)};
}

export async function restoreEncryptionRequired(databaseId: string) {
    const database = await db.query.database.findFirst({
        where: eq(drizzleDb.schemas.database.id, databaseId),
        with: {project: {with: {organization: {columns: {encryption: true}}}}},
    });
    const [system] = await db.select().from(drizzleDb.schemas.setting).where(eq(drizzleDb.schemas.setting.name, "system"));
    return resolveEncryptionSource({
        system: system?.encryption,
        organization: database?.project?.organization?.encryption,
        project: database?.project?.encryption,
        database: database?.encryption,
    }) !== null;
}
