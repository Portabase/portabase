import {bigint, boolean, index, jsonb, numeric, pgEnum, pgTable, text, timestamp, uuid} from "drizzle-orm/pg-core";
import {relations, sql} from "drizzle-orm";
import {createSelectSchema} from "drizzle-zod";
import {z} from "zod";
import {timestamps} from "@/db/schema/00_common";
import {database} from "@/db/schema/07_database";
import {StorageChannel, storageChannel} from "@/db/schema/12_storage-channel";
import {backupPresenceEnum, backupStorageStatusEnum} from "@/db/schema/14_storage-backup";

export const logStreamStateEnum = pgEnum("log_stream_state", ["starting", "streaming", "stalled", "broken", "stopped"]);

export type LogStreamGap = { from: string; to: string; at: string };

export type LogStreamHealth = {
    checkedAt: string;
    pendingCommits: boolean;
    slot?: { walStatus: string | null; safeWalSize: number | null; keepLimit: number | null };
};

export const logStream = pgTable("log_streams", {
    databaseId: uuid("database_id").primaryKey().references(() => database.id, {onDelete: "cascade"}),
    epoch: uuid("epoch").notNull().defaultRandom(),
    state: logStreamStateEnum("state").notNull().default("starting"),
    cursorPosition: numeric("cursor_position", {precision: 39, scale: 0}),
    cursorLineage: text("cursor_lineage"),
    cursorCoveredUntil: timestamp("cursor_covered_until", {withTimezone: true}),
    cursorTailHash: text("cursor_tail_hash"),
    lastShippedAt: timestamp("last_shipped_at", {withTimezone: true}),
    reportedLineage: text("reported_lineage"),
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", {withTimezone: true}),
    gap: jsonb("gap").$type<LogStreamGap>(),
    health: jsonb("health").$type<LogStreamHealth>(),
    sourceAlertAt: timestamp("source_alert_at", {withTimezone: true}),
    ...timestamps,
});

export const logArchive = pgTable("log_archives", {
    id: uuid("id").primaryKey().defaultRandom(),
    databaseId: uuid("database_id").notNull().references(() => database.id, {onDelete: "cascade"}),
    lineage: text("lineage").notNull(),
    epoch: uuid("epoch").notNull(),
    startPosition: numeric("start_position", {precision: 39, scale: 0}).notNull(),
    endPosition: numeric("end_position", {precision: 39, scale: 0}).notNull(),
    coveredUntil: timestamp("covered_until", {withTimezone: true}),
    lastCommitAt: timestamp("last_commit_at", {withTimezone: true}),
    size: bigint("size", {mode: "number"}),
    status: backupStorageStatusEnum("status").notNull().default("pending"),
    gapBefore: boolean("gap_before").notNull().default(false),
    tailHash: text("tail_hash"),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    ...timestamps,
}, (table) => [
    index("idx_log_archives_run").on(table.databaseId, table.lineage, table.startPosition).where(sql`deleted_at IS NULL`),
]);

export const logArchiveStorage = pgTable("log_archive_storage", {
    id: uuid("id").primaryKey().defaultRandom(),
    logArchiveId: uuid("log_archive_id").notNull().references(() => logArchive.id, {onDelete: "cascade"}),
    storageChannelId: uuid("storage_channel_id").notNull().references(() => storageChannel.id, {onDelete: "cascade"}),
    status: backupStorageStatusEnum("status").notNull().default("pending"),
    path: text("path"),
    size: bigint("size", {mode: "number"}),
    presence: backupPresenceEnum("presence").notNull().default("unknown"),
    lastCheckedAt: timestamp("last_checked_at", {withTimezone: true}),
    lastCheckError: text("last_check_error"),
    encryptionKey: text("encryption_key"),
    ...timestamps,
}, (table) => [
    index("idx_log_archive_storage_archive").on(table.logArchiveId),
    index("idx_log_archive_storage_presence_due").on(table.presence, table.lastCheckedAt).where(sql`deleted_at IS NULL AND status = 'success'`),
]);

export const logStreamRelations = relations(logStream, ({one}) => ({
    database: one(database, {fields: [logStream.databaseId], references: [database.id]}),
}));

export const logArchiveRelations = relations(logArchive, ({one, many}) => ({
    database: one(database, {fields: [logArchive.databaseId], references: [database.id]}),
    storages: many(logArchiveStorage),
}));

export const logArchiveStorageRelations = relations(logArchiveStorage, ({one}) => ({
    logArchive: one(logArchive, {fields: [logArchiveStorage.logArchiveId], references: [logArchive.id]}),
    storageChannel: one(storageChannel, {fields: [logArchiveStorage.storageChannelId], references: [storageChannel.id]}),
}));

export const logStreamSchema = createSelectSchema(logStream, {
    gap: z.object({from: z.string(), to: z.string(), at: z.string()}).nullable(),
});
export type LogStream = z.infer<typeof logStreamSchema>;

export const logArchiveSchema = createSelectSchema(logArchive, {
    meta: z.record(z.string(), z.unknown()).nullable(),
});
export type LogArchive = z.infer<typeof logArchiveSchema>;

export const logArchiveStorageSchema = createSelectSchema(logArchiveStorage);
export type LogArchiveStorage = z.infer<typeof logArchiveStorageSchema>;

export type LogArchiveStorageWith = LogArchiveStorage & {
    storageChannel?: StorageChannel | null;
};
