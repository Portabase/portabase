import { z } from "zod";
import { EDbmsSchema } from "@/db/schema/types";
import { canonicalize } from "@/lib/utils";
import { METHOD_LABELS } from "@/features/database/utils/backup-method";
import { MIN_LOG_STREAM_AGENT_VERSION, MIN_POSTGRES_TLS_AGENT_VERSION } from "@/features/agents/utils/version";

const req = (label: string) =>
  z.string({ error: `${label} is required` }).min(1, `${label} is required`);

const host = req("Host");
const port = z.coerce
  .number({ error: "Port is required" })
  .int("Port must be a whole number")
  .min(1, "Port must be >= 1")
  .max(65535, "Port must be <= 65535");
const blankToUndefined = (value: unknown) => (value === "" || value === null || value === undefined ? undefined : value);
const portOptional = z.preprocess(
  blankToUndefined,
  z.coerce
    .number()
    .int("Port must be a whole number")
    .min(1, "Port must be >= 1")
    .max(65535, "Port must be <= 65535")
    .optional(),
);
const username = req("Username");
const password = req("Password");
const databaseName = req("Database");

const PostgresOptionsBase = z.object({
  keep_ownership: z.boolean().optional(),
  clean_mode: z
    .enum(["none", "clean", "drop_schemas", "drop_database"])
    .nullish(),
  ssl_mode: z.enum(["disable", "prefer", "require", "verify-ca", "verify-full"]).nullish(),
  ssl_root_cert: z.string().optional(),
  ssl_cert: z.string().optional(),
  ssl_key: z.string().optional(),
});

export const PostgresqlConfigSchema = z.object({
  host, port, username, password: z.string().optional(), database: databaseName,
  options: PostgresOptionsBase.extend({
    exclude_tables: z.array(z.string()).optional(),
    exclude_schemas: z.array(z.string()).optional(),
  }).optional(),
});
const ChainOptions = {
  method: z.enum(["archive", "physical"]).optional(),
  full_every_days: z.preprocess(
    blankToUndefined,
    z.coerce.number().int("Must be a whole number").min(1, "Must be >= 1").optional(),
  ),
};

const PitrOptions = {
  pitr: z.boolean().optional(),
  log_ship_seconds: z.preprocess(
    blankToUndefined,
    z.coerce.number().int("Must be a whole number").min(10, "Must be between 10 and 3600").max(3600, "Must be between 10 and 3600").optional(),
  ),
};

export const PostgresqlClusterConfigSchema = z.object({
  host, port, username, password: z.string().optional(),
  database: z.string().optional().default("postgres"),
  options: PostgresOptionsBase.extend(ChainOptions).extend(PitrOptions)
    .superRefine((options, ctx) => {
      if (options.pitr && options.method !== "physical") {
        ctx.addIssue({ code: "custom", path: ["pitr"], message: "Point-in-time recovery needs the physical method" });
      }
    })
    .optional(),
});
export type PostgresqlClusterOptions = NonNullable<z.infer<typeof PostgresqlClusterConfigSchema>["options"]>;
export const MysqlConfigSchema = z.object({
  host, port, username, password, database: databaseName,
  max_packet_size: z.string().optional().default("512M"),
});
export const MariadbConfigSchema = MysqlConfigSchema;
const MssqlOptionsSchema = z
  .object({
    backup_format: z.enum(["dacpac", "bacpac", "bak"]).nullish(),
    bak_server_path: z.string().optional(),
    bak_agent_path: z.string().optional(),
    bak_verify: z.boolean().optional(),
  })
  .superRefine((options, ctx) => {
    if (options.backup_format !== "bak") return;
    for (const [key, label] of [
      ["bak_server_path", "Folder on SQL Server"],
      ["bak_agent_path", "Folder on the agent"],
    ] as const) {
      if (!options[key]?.trim()) {
        ctx.addIssue({ code: "custom", path: [key], message: `${label} is required` });
      }
    }
  })
  .optional();

export const MssqlConfigSchema = z.object({
  host, port, username, password, database: databaseName, options: MssqlOptionsSchema,
});
export const Db2ConfigSchema = z
  .object({
    database: databaseName,
    host: z.string().optional(),
    port: portOptional,
    username: z.string().optional(),
    password: z.string().optional(),
    options: z
      .object({
        instance: z.string().optional(),
        bak_server_path: z.string().optional(),
        bak_agent_path: z.string().optional(),
        ...ChainOptions,
      })
      .optional(),
  })
  .superRefine((config, ctx) => {
    if (!config.host?.trim()) return;
    const required = [
      [["username"], config.username, "Username"],
      [["password"], config.password, "Password"],
      [["options", "bak_server_path"], config.options?.bak_server_path, "Folder on the Db2 server"],
      [["options", "bak_agent_path"], config.options?.bak_agent_path, "Folder on the agent"],
    ] as const;
    for (const [path, value, label] of required) {
      if (!value?.trim()) {
        ctx.addIssue({ code: "custom", path: [...path], message: `${label} is required for a remote Db2 server` });
      }
    }
    const allowed = [
      [["host"], config.host, /^[A-Za-z0-9._:-]+$/, "letters, digits and . _ : -"],
      [["username"], config.username, /^[A-Za-z0-9_]+$/, "letters, digits and _"],
      [["options", "bak_server_path"], config.options?.bak_server_path, /^[A-Za-z0-9_./\\:-]+$/, "letters, digits and _ . / \\ : -"],
      [["options", "bak_agent_path"], config.options?.bak_agent_path, /^[A-Za-z0-9_./\\:-]+$/, "letters, digits and _ . / \\ : -"],
    ] as const;
    for (const [path, value, pattern, characters] of allowed) {
      const trimmed = value?.trim();
      if (trimmed && !pattern.test(trimmed)) {
        ctx.addIssue({ code: "custom", path: [...path], message: `Only ${characters} are allowed` });
      }
    }
  });
export const SupabaseConfigSchema = z.object({
  host, port, username, password,
  database: z.string().optional().default("postgres"),
});
const MongoOptionsSchema = z
  .object({
    auth_source: z.string().optional(),
    replica_set: z.string().optional(),
    tls: z.boolean().optional(),
    exclude_collections: z.array(z.string()).optional(),
    exclude_collections_with_prefix: z.array(z.string()).optional(),
  })
  .optional();

export const MongodbConfigSchema = z.object({
  host, port: portOptional, database: databaseName,
  username: z.string().optional(), password: z.string().optional(),
  options: MongoOptionsSchema,
});
export const RedisConfigSchema = z.object({
  host, port,
  database: z.string().optional(),
  username: z.string().optional(), password: z.string().optional(),
});
export const ValkeyConfigSchema = RedisConfigSchema;
export const FirebirdConfigSchema = z.object({
  host, port, database: databaseName,
  username: z.string().optional(), password: z.string().optional(),
});
export const SqliteConfigSchema = z.object({
  path: req("Path"),
  database: z.string().optional(),
});
export const DockerVolumeConfigSchema = z.object({
  volume_name: req("Volume name"),
  container_name: z.string().optional(),
});
export const FilesConfigSchema = z.object({
  path: req("Path").refine(
    (p) => p.startsWith("/") && p.replace(/\/+$/, "") !== "",
    "Path must be absolute and not /",
  ),
  options: z
    .object({
      exclude: z.array(z.string()).optional(),
      one_file_system: z.boolean().optional(),
      method: z.enum(["archive", "snapshot", "sync", "copy"]).optional(),
      max_delete: z.preprocess(
        blankToUndefined,
        z.coerce.number().int("Must be a whole number").min(0, "Must be >= 0").optional(),
      ),
      max_delete_size: z.preprocess(
        blankToUndefined,
        z.string().regex(/^\d+(\.\d+)?[bkmgtp]?$/i, "A size such as 500M or 10G").optional(),
      ),
    })
    .optional(),
});

const BaseDb = z.object({
  name: req("Name").max(255),
});

export const DatabaseConfigFormSchema = z.discriminatedUnion("dbms", [
  BaseDb.extend({ dbms: z.literal("postgresql"), config: PostgresqlConfigSchema }),
  BaseDb.extend({ dbms: z.literal("postgresql-cluster"), config: PostgresqlClusterConfigSchema }),
  BaseDb.extend({ dbms: z.literal("mysql"), config: MysqlConfigSchema }),
  BaseDb.extend({ dbms: z.literal("mariadb"), config: MariadbConfigSchema }),
  BaseDb.extend({ dbms: z.literal("mssql"), config: MssqlConfigSchema }),
  BaseDb.extend({ dbms: z.literal("db2"), config: Db2ConfigSchema }),
  BaseDb.extend({ dbms: z.literal("supabase"), config: SupabaseConfigSchema }),
  BaseDb.extend({ dbms: z.literal("mongodb"), config: MongodbConfigSchema }),
  BaseDb.extend({ dbms: z.literal("redis"), config: RedisConfigSchema }),
  BaseDb.extend({ dbms: z.literal("valkey"), config: ValkeyConfigSchema }),
  BaseDb.extend({ dbms: z.literal("firebird"), config: FirebirdConfigSchema }),
  BaseDb.extend({ dbms: z.literal("sqlite"), config: SqliteConfigSchema }),
  BaseDb.extend({ dbms: z.literal("docker-volume"), config: DockerVolumeConfigSchema }),
  BaseDb.extend({ dbms: z.literal("files"), config: FilesConfigSchema }),
]);

export type DatabaseConfigFormType = z.infer<typeof DatabaseConfigFormSchema>;

export type FieldDef = {
  name: string;
  label: string;
  widget: "text" | "password" | "number" | "switch" | "select" | "lines";
  placeholder?: string;
  options?: { value: string; label: string }[];
  clearable?: boolean;
  description?: string;
  docsHref?: string;
  lockedOnEdit?: boolean;
  minAgentVersion?: string;
  visibleWhen?: (values: { config?: { host?: unknown; options?: Record<string, unknown> } }) => boolean;
};

const f = (name: string, label: string, widget: FieldDef["widget"], placeholder?: string, options?: FieldDef["options"]): FieldDef =>
  ({ name: `config.${name}`, label, widget, placeholder, options });

const HOST = f("host", "Host *", "text", "e.g. postgres");
const PORT = f("port", "Port *", "number", "e.g. 5432");
const PORT_OPT = f("port", "Port", "number", "e.g. 27017");
const USER = f("username", "Username *", "text", "e.g. postgres");
const USER_OPT = f("username", "Username", "text", "optional");
const PASS = f("password", "Password *", "password", "••••••••");
const PASS_OPT = f("password", "Password", "password", "optional");
const DB = f("database", "Database *", "text", "e.g. app_db");
const DB_OPT = f("database", "Database", "text", "optional");
const KEEP_OWNERSHIP: FieldDef = {
  ...f("options.keep_ownership", "Keep ownership", "switch"),
  description:
    "Applies to restores. Off: restored objects belong to the username above, so use the role your application connects with. On: owners and grants come back as in the backup, restore as a superuser.",
  docsHref: "https://portabase.io/docs/agent/db/postgresql/options#who-owns-the-restored-objects",
};
const CLEAN_MODE: FieldDef = {
  ...f("options.clean_mode", "Clean mode", "select", undefined, [
    { value: "none", label: "none" },
    { value: "clean", label: "clean (agent default)" },
    { value: "drop_schemas", label: "drop_schemas" },
    { value: "drop_database", label: "drop_database" },
  ]),
  clearable: true,
  description:
    "How the target is cleaned before a restore. drop_schemas needs the username to own every schema and hold CREATE on the database.",
  docsHref: "https://portabase.io/docs/agent/db/postgresql/options#clean-mode",
};
const EXCLUDE_TABLES: FieldDef = {
  ...f("options.exclude_tables", "Exclude tables", "lines", "public.search_index__*"),
  description:
    "One pg_dump pattern per line (--exclude-table). Excluded tables are dropped on restore with drop_schemas or drop_database.",
};
const EXCLUDE_SCHEMAS: FieldDef = {
  ...f("options.exclude_schemas", "Exclude schemas", "lines", "metabase_tmp"),
  description:
    "One pg_dump pattern per line (--exclude-schema). Excluded schemas are dropped on restore with drop_schemas or drop_database.",
};
export const postgresTlsOn = (config: unknown) => {
  const mode = (config as { options?: { ssl_mode?: unknown } } | null)?.options?.ssl_mode;
  return Boolean(mode) && mode !== "disable";
};
const tlsEnabled: FieldDef["visibleWhen"] = (values) => postgresTlsOn(values.config);
const SSL_MODE: FieldDef = {
  ...f("options.ssl_mode", "TLS mode", "select", undefined, [
    { value: "disable", label: "disable (agent default)" },
    { value: "prefer", label: "prefer" },
    { value: "require", label: "require" },
    { value: "verify-ca", label: "verify-ca" },
    { value: "verify-full", label: "verify-full" },
  ]),
  clearable: true,
  minAgentVersion: MIN_POSTGRES_TLS_AGENT_VERSION,
  description:
    "Same meaning as libpq sslmode. require encrypts without checking the server; verify-ca checks its certificate, verify-full also checks the host name.",
  docsHref: "https://portabase.io/docs/agent/db/postgresql#tls",
};
const SSL_ROOT_CERT: FieldDef = {
  ...f("options.ssl_root_cert", "Root certificate", "text", "/certs/ca.crt"),
  visibleWhen: tlsEnabled,
  description: "Path on the agent, or system for its trust store. Required for verify-ca and verify-full.",
};
const SSL_CERT: FieldDef = {
  ...f("options.ssl_cert", "Client certificate", "text", "/certs/client.crt"),
  visibleWhen: tlsEnabled,
  description: "Path on the agent, set with the client key for certificate authentication.",
};
const SSL_KEY: FieldDef = {
  ...f("options.ssl_key", "Client key", "text", "/certs/client.key"),
  visibleWhen: tlsEnabled,
};
const syncOnly: FieldDef["visibleWhen"] = (values) => values.config?.options?.method === "sync";
const physicalOnly: FieldDef["visibleWhen"] = (values) => values.config?.options?.method === "physical";
const notPhysical: FieldDef["visibleWhen"] = (values) => values.config?.options?.method !== "physical";
const FULL_EVERY_DAYS: FieldDef = {
  ...f("options.full_every_days", "Start a new full backup every N days", "number", "7"),
  visibleWhen: physicalOnly,
  description: "A new full backup starts the next chain once the current one is this many days old. Defaults to 7.",
};
const pitrOn: FieldDef["visibleWhen"] = (values) =>
  values.config?.options?.method === "physical" && values.config?.options?.pitr === true;
const PITR: FieldDef = {
  ...f("options.pitr", "Point-in-time recovery", "switch"),
  visibleWhen: physicalOnly,
  minAgentVersion: MIN_LOG_STREAM_AGENT_VERSION,
  description:
    "Archives the WAL continuously so the cluster can be restored to any moment. Needs max_slot_wal_keep_size set and GRANT EXECUTE ON FUNCTION pg_switch_wal() to the role.",
  docsHref: "https://portabase.io/docs/agent/db/postgresql#point-in-time-recovery",
};
const LOG_SHIP_SECONDS: FieldDef = {
  ...f("options.log_ship_seconds", "Ship WAL every N seconds", "number", "60"),
  visibleWhen: pitrOn,
};
const BACKUP_FORMAT: FieldDef = {
  ...f("options.backup_format", "Backup format", "select", undefined, [
    { value: "dacpac", label: "dacpac (agent default)" },
    { value: "bacpac", label: "bacpac" },
    { value: "bak", label: "bak (native BACKUP DATABASE)" },
  ]),
  clearable: true,
  description:
    "bak suits applications that reference other databases, and is the only format consistent while the database is being written to. It needs a folder shared between SQL Server and the agent, and does not work on Azure SQL Database.",
};
const db2Remote: FieldDef["visibleWhen"] = (values) => Boolean(String(values.config?.host ?? "").trim());
const bakOnly: FieldDef["visibleWhen"] = (values) => values.config?.options?.backup_format === "bak";
const BAK_SERVER_PATH: FieldDef = {
  ...f("options.bak_server_path", "Folder on SQL Server *", "text", "D:\\PortabaseBackups"),
  visibleWhen: bakOnly,
  description: "The shared folder as SQL Server sees it. Its service account must be able to write there.",
};
const BAK_AGENT_PATH: FieldDef = {
  ...f("options.bak_agent_path", "Folder on the agent *", "text", "/mnt/sql-backups"),
  visibleWhen: bakOnly,
  description: "The same folder as the agent sees it, mounted into its container. The agent must be able to read, write and delete there.",
};
const BAK_VERIFY: FieldDef = {
  ...f("options.bak_verify", "Verify backup (RESTORE VERIFYONLY)", "switch"),
  visibleWhen: bakOnly,
  description: "Reads the whole backup again on SQL Server after each run, which adds I/O on the server.",
};

export const databaseFieldDefs: Record<EDbmsSchema, FieldDef[]> = {
  postgresql: [HOST, PORT, USER, PASS_OPT, DB, SSL_MODE, SSL_ROOT_CERT, SSL_CERT, SSL_KEY, KEEP_OWNERSHIP, CLEAN_MODE, EXCLUDE_TABLES, EXCLUDE_SCHEMAS],
  "postgresql-cluster": [
    HOST, PORT, USER, PASS_OPT, SSL_MODE, SSL_ROOT_CERT, SSL_CERT, SSL_KEY,
    {
      ...f("options.method", "Method *", "select", undefined, [
        { value: "archive", label: METHOD_LABELS.archive },
        { value: "physical", label: METHOD_LABELS.physical },
      ]),
      lockedOnEdit: true,
      description: "Archive: pg_dumpall. Physical: a full backup then incrementals (PostgreSQL 17+). Cannot be changed later.",
      docsHref: "https://portabase.io/docs/agent/db/postgresql#physical-incremental-backups",
    },
    FULL_EVERY_DAYS,
    PITR,
    LOG_SHIP_SECONDS,
    { ...f("database", "Database", "text", "defaults to postgres"), visibleWhen: notPhysical },
  ],
  mysql: [HOST, PORT, USER, PASS, DB, f("max_packet_size", "Max packet size", "text", "512M")],
  mariadb: [HOST, PORT, USER, PASS, DB, f("max_packet_size", "Max packet size", "text", "512M")],
  mssql: [HOST, PORT, USER, PASS, DB, BACKUP_FORMAT, BAK_SERVER_PATH, BAK_AGENT_PATH, BAK_VERIFY],
  db2: [
    {
      ...f("database", "Database *", "text", "e.g. TESTDB"),
      description: "Database name on the Db2 server.",
      docsHref: "https://portabase.io/docs/agent/db/db2",
    },
    {
      ...f("host", "Host", "text", "optional"),
      description: "Leave empty when the agent runs on the Db2 server. Set it to reach a remote server: the agent then needs IBM's Db2 client (see docs).",
      docsHref: "https://portabase.io/docs/agent/db/db2#remote-mode",
    },
    { ...f("port", "Port", "number", "50000"), visibleWhen: db2Remote },
    { ...USER_OPT, description: "Required when Host is set. Otherwise optional: leave empty to use the instance owner's operating system authentication." },
    { ...PASS_OPT, description: "Required when Host is set." },
    {
      ...f("options.bak_server_path", "Folder on the Db2 server *", "text", "/database/portabase"),
      visibleWhen: db2Remote,
      description: "The shared folder as the Db2 server sees it. The instance owner must be able to write there.",
    },
    {
      ...f("options.bak_agent_path", "Folder on the agent *", "text", "/mnt/db2-backups"),
      visibleWhen: db2Remote,
      description: "The same folder as the agent sees it, mounted into its container.",
    },
    {
      ...f("options.instance", "Instance owner", "text", "db2inst1"),
      description: "OS user owning the local Db2 instance (the client instance in remote mode). Defaults to db2inst1.",
    },
    {
      ...f("options.method", "Method *", "select", undefined, [
        { value: "archive", label: "Full backups" },
        { value: "physical", label: "Incremental (full + deltas)" },
      ]),
      lockedOnEdit: true,
      description: "Incremental: a full backup, then Db2 incremental delta backups. Needs TRACKMOD YES on the database. Cannot be changed later.",
      docsHref: "https://portabase.io/docs/agent/db/db2#incremental-backups",
    },
    FULL_EVERY_DAYS,
  ],
  supabase: [
    {
      ...f("host", "Host *", "text", "aws-0-<region>.pooler.supabase.com"),
      description: "Session pooler (IPv4) or direct connection db.<project-ref>.supabase.co. Not the transaction pooler (port 6543).",
      docsHref: "https://portabase.io/docs/agent/db/supabase",
    },
    f("port", "Port *", "number", "5432"),
    f("username", "Username *", "text", "postgres.<project-ref>"),
    PASS,
    {
      ...f("database", "Database", "text", "defaults to postgres"),
      description: "Backups use the Supabase CLI (roles, schema, data). A restore only succeeds on a new, empty Supabase project.",
    },
  ],
  mongodb: [
    {
      ...HOST,
      description:
        "Single host, or a comma-separated replica-set list (host1:port1,host2:port2,host3:port3). With a list, leave Port empty.",
    },
    PORT_OPT, DB, USER_OPT, PASS_OPT,
    f("options.auth_source", "Auth source", "text", "defaults to admin"),
    f("options.replica_set", "Replica set", "text", "optional"),
    f("options.tls", "TLS", "switch"),
    {
      ...f("options.exclude_collections", "Exclude collections", "lines", "events\nsessions"),
      description:
        "One collection name per line (--excludeCollection). Collections already in the target are left untouched on restore.",
    },
    {
      ...f("options.exclude_collections_with_prefix", "Exclude collections with prefix", "lines", "cache_\ntmp_"),
      description:
        "One prefix per line (--excludeCollectionsWithPrefix). Collections already in the target are left untouched on restore.",
    },
  ],
  redis: [HOST, PORT, DB_OPT, USER_OPT, PASS_OPT],
  valkey: [HOST, PORT, DB_OPT, USER_OPT, PASS_OPT],
  firebird: [HOST, PORT, DB, USER_OPT, PASS_OPT],
  sqlite: [f("path", "Path *", "text", "/data/app.db"), DB_OPT],
  "docker-volume": [f("volume_name", "Volume name *", "text", "e.g. postgres_data"), f("container_name", "Container name", "text", "optional")],
  files: [
    f("path", "Path *", "text", "/data/files"),
    {
      ...f("options.method", "Method *", "select", undefined, [
        { value: "archive", label: "Archive (tar)" },
        { value: "snapshot", label: "Snapshots" },
        { value: "sync", label: "Sync" },
        { value: "copy", label: "Copy" },
      ]),
      lockedOnEdit: true,
      description:
        "Archive: one tar(.gz) file per run. Snapshots: incremental, deduplicated restic history. " +
        "Sync: a mirror of the directory on each storage; deletions and ransomware propagate, keep Archive or Snapshots for history. " +
        "Copy: like Sync, but files removed from the source are kept on the storage. " +
        "Set at creation; it cannot be changed afterwards.",
    },
    {
      ...f("options.exclude", "Exclude", "lines", "node_modules\n*.tmp\n/cache"),
      description:
        "One pattern per line. Without a leading / it matches at any depth; with a leading / it is relative to Path. " +
        "With Sync, files matching a pattern are deleted from the replica on the next run; with Copy they stay.",
    },
    f("options.one_file_system", "Stay on one file system", "switch"),
    {
      ...f("options.max_delete", "Max deletions per run", "number", "e.g. 100"),
      visibleWhen: syncOnly,
      description:
        "A run that would delete more files, or more data, than these limits fails before deleting anything. " +
        "To accept a large deletion, clear the limit, run, then set it back. Checking costs one extra listing per run.",
    },
    {
      ...f("options.max_delete_size", "Max deleted size per run", "text", "e.g. 10G"),
      visibleWhen: syncOnly,
      description: "A size such as 500M or 10G (B, K, M, G, T or P); a number without suffix is in KiB.",
    },
  ],
};

export const databaseTypeOptions: { value: EDbmsSchema; label: string }[] = [
  { value: "postgresql", label: "PostgreSQL" },
  { value: "postgresql-cluster", label: "PostgreSQL Cluster" },
  { value: "mysql", label: "MySQL" },
  { value: "mariadb", label: "MariaDB" },
  { value: "mssql", label: "MSSQL" },
  { value: "db2", label: "IBM Db2" },
  { value: "supabase", label: "Supabase" },
  { value: "mongodb", label: "MongoDB" },
  { value: "redis", label: "Redis" },
  { value: "valkey", label: "Valkey" },
  { value: "firebird", label: "Firebird" },
  { value: "sqlite", label: "SQLite" },
  { value: "docker-volume", label: "Docker Volume" },
  { value: "files", label: "Files" },
];

export function defaultConfigFor(dbms: EDbmsSchema): Record<string, unknown> {
  switch (dbms) {
    case "postgresql":
      return {};
    case "postgresql-cluster":
      return { options: { method: "archive" } };
    case "mysql":
    case "mariadb":
      return { max_packet_size: "512M" };
    case "files":
      return { path: "", options: { exclude: [], one_file_system: false, method: "archive" } };
    default:
      return {};
  }
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AgentConfigFormShape = {
  name: string;
  dbms: EDbmsSchema;
  config: Record<string, unknown>;
};


export function pruneAgentConfig(
  config: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = Object.fromEntries(
    Object.entries(config ?? {}).filter(([, value]) => value !== ""),
  );
  if (!("options" in out)) return out;

  const options = out.options;
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    delete out.options;
    return out;
  }

  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options as Record<string, unknown>)) {
    if (value === undefined || value === null || value === "") continue;
    if (value === false) continue; // default-off switches (keep_ownership, tls) ship nothing
    if (Array.isArray(value)) {
      const items = value
        .map((v) => (typeof v === "string" ? v.trim() : v))
        .filter((v) => v !== "" && v !== null && v !== undefined);
      if (items.length > 0) kept[key] = items;
      continue;
    }
    kept[key] = value;
  }

  if (Object.keys(kept).length > 0) out.options = kept;
  else delete out.options;
  return out;
}

export function toAgentConfigJson(
  values: { name?: string; dbms?: EDbmsSchema; config?: Record<string, unknown> },
  generatedId?: string,
): Record<string, unknown> {
  return {
    name: values.name ?? "",
    type: values.dbms,
    ...pruneAgentConfig(values.config),
    ...(generatedId ? { generated_id: generatedId } : {}),
  };
}

export function agentConfigSignature(
  values: { name?: string; dbms?: EDbmsSchema; config?: Record<string, unknown> },
  generatedId?: string,
): string {
  const parsed = DatabaseConfigFormSchema.safeParse(values);
  const source = parsed.success ? (parsed.data as typeof values) : values;
  return JSON.stringify(canonicalize(toAgentConfigJson(source, generatedId)));
}

export function fromAgentConfigJson(obj: Record<string, unknown>): {
  form: AgentConfigFormShape;
  generatedId?: string;
} {
  const { name, type, generated_id, ...rest } = obj as Record<string, unknown>;
  return {
    form: {
      name: typeof name === "string" ? name : "",
      dbms: type as EDbmsSchema,
      config: rest,
    },
    generatedId: typeof generated_id === "string" ? generated_id : undefined,
  };
}
