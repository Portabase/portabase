import {
  MemberWithUser,
  Organization,
  OrganizationWithMembersAndUsers,
} from "@/db/schema/03_organization";
import { OrganizationMember } from "@/db/schema/04_member";
import { OrganizationInvitation } from "@/db/schema/05_invitation";
import { User } from "@/db/schema/02_user";

export function buildOrganizationWithMembers(
  rows: {
    organization: Organization;
    member: OrganizationMember | null;
    invitation: OrganizationInvitation | null;
    user: User | null;
  }[],
): OrganizationWithMembersAndUsers | null {
  if (rows.length === 0) return null;

  const org = rows[0].organization;

  const invitations: OrganizationInvitation[] = rows
    .filter((r) => r.invitation)
    .map((r) => ({
      ...r.invitation!,
    }));

  const members: MemberWithUser[] = rows
    .filter((r) => r.member && r.user)
    .map((r) => ({
      ...r.member!,
      user: r.user!,
    }));

  return {
    ...org,
    invitations,
    members,
  };
}

export function getFileExtension(dbType: string) {
  switch (dbType) {
    case "postgresql":
      return ".dump";
    case "mysql":
      return ".sql";
    default:
      return ".dump";
  }
}

const GZIP_ACCEPT: Record<string, string[]> = {
  "application/gzip": [".tar.gz", ".tgz"],
  "application/x-gzip": [".tar.gz", ".tgz"],
};

const ENCRYPTED_ACCEPT: Record<string, string[]> = {
  "application/octet-stream": [".enc"],
};

function mergeAccept(
  base: Record<string, string[]>,
  extra: Record<string, string[]>,
): Record<string, string[]> {
  const out: Record<string, string[]> = { ...base };
  for (const [mime, exts] of Object.entries(extra)) {
    out[mime] = Array.from(new Set([...(out[mime] ?? []), ...exts]));
  }
  return out;
}

export function getFileHeadersBasedOnDbms(
  dbType: string,
): Record<string, string[]> {
  let base: Record<string, string[]>;
  switch (dbType) {
    case "postgresql":
      base = { "application/octet-stream": [".dump"] };
      break;
    case "mysql":
    case "mariadb":
    case "postgresql-cluster":
      // postgresql-cluster archives are plain pg_dumpall scripts replayed with psql.
      base = {
        "application/sql": [".sql"],
        "application/x-sql": [".sql"],
      };
      break;
    case "mongodb":
      base = { "application/gzip": [".archive.gz"] };
      break;
    case "firebird":
      base = { "application/octet-stream": [".fbk"] };
      break;
    case "valkey":
    case "redis":
      base = { "application/octet-stream": [".rdb"] };
      break;
    case "sqlite":
      base = { "application/octet-stream": [".backup"] };
      break;
    case "mssql":
      base = { "application/octet-stream": [".bacpac", ".dacpac", ".bak"] };
      break;
    case "db2":
      base = { "application/octet-stream": [".001"] };
      break;
    case "supabase":
      base = {};
      break;
    default:
      throw new Error(`Unsupported database type: ${dbType}`);
  }
  return mergeAccept(mergeAccept(base, GZIP_ACCEPT), ENCRYPTED_ACCEPT);
}

export function getArchiveEntryMatcher(dbType: string): RegExp {
  switch (dbType) {
    case "postgresql":
      return /(\.dump$|\.dmp$|(^|\/)toc\.dat$)/i;
    case "mysql":
    case "mariadb":
    case "postgresql-cluster":
      return /\.sql$/i;
    case "mongodb":
      return /(\.archive(\.gz)?$|\.bson(\.gz)?$)/i;
    case "valkey":
    case "redis":
      return /\.rdb$/i;
    case "sqlite":
      return /(\.backup$|\.sqlite$|\.db$)/i;
    case "firebird":
      return /\.fbk$/i;
    case "mssql":
      return /\.(bacpac|dacpac|bak)$/i;
    case "db2":
      return /\.001$/i;
    case "supabase":
      return /(^|\/)(roles|schema|data)\.sql$/i;
    default:
      throw new Error(`Unsupported database type: ${dbType}`);
  }
}
