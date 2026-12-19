import type { DashboardViewer } from "@/features/stats/types";

export type DatabaseFootprintRow = {
  databaseId: string;
  name: string;
  dbms: string;
  deleted: boolean;
  projectId: string | null;
  projectName: string | null;
  organizationId: string | null;
  organizationName: string | null;
  agentOrganizationIds: string[];
  totalBytes: number;
  backupCount: number;
};

export type DatabaseUsageGrouping = "type" | "database" | "project" | "organization";

export type DatabaseUsageTile = {
  key: string;
  label: string;
  detail: string | null;
  kind: "item" | "noProject" | "hidden" | "more";
  totalBytes: number;
  databaseCount: number;
  backupCount: number;
  dbms: string | null;
  href: string | null;
};

export type DatabaseUsage = Record<DatabaseUsageGrouping, DatabaseUsageTile[]>;

const MAX_ITEM_TILES = 11;
const ROLES_SEEING_UNASSIGNED = ["owner", "admin"];

function emptyTile(
  key: string,
  label: string,
  kind: DatabaseUsageTile["kind"],
  dbms: string | null = null,
  href: string | null = null,
  detail: string | null = null,
): DatabaseUsageTile {
  return { key, label, detail, kind, totalBytes: 0, databaseCount: 0, backupCount: 0, dbms, href };
}

function addRow(
  tiles: Map<string, DatabaseUsageTile>,
  row: DatabaseFootprintRow,
  createTile: () => DatabaseUsageTile,
) {
  const tile = createTile();
  const existing = tiles.get(tile.key) ?? tile;
  existing.totalBytes += row.totalBytes;
  existing.databaseCount += 1;
  existing.backupCount += row.backupCount;
  tiles.set(tile.key, existing);
}

function isVisible(row: DatabaseFootprintRow, viewer: DashboardViewer) {
  const roles = viewer.roles;
  if (roles === null) return true;
  if (row.organizationId !== null) return Object.hasOwn(roles, row.organizationId);
  return row.agentOrganizationIds.some((organizationId) =>
    ROLES_SEEING_UNASSIGNED.includes(roles[organizationId]),
  );
}

const bySizeDescending = (left: DatabaseUsageTile, right: DatabaseUsageTile) =>
  right.totalBytes - left.totalBytes;

function withTopItems(tiles: Map<string, DatabaseUsageTile>): DatabaseUsageTile[] {
  const all = [...tiles.values()];
  const items = all.filter((tile) => tile.kind === "item").sort(bySizeDescending);
  const kept = items.slice(0, MAX_ITEM_TILES);
  const merged = items.slice(MAX_ITEM_TILES);
  if (merged.length > 0) {
    const more = emptyTile("more", `+${merged.length} more`, "more");
    for (const tile of merged) {
      more.totalBytes += tile.totalBytes;
      more.databaseCount += tile.databaseCount;
      more.backupCount += tile.backupCount;
    }
    kept.push(more);
  }
  return [...kept, ...all.filter((tile) => tile.kind !== "item")];
}

export function groupDatabaseUsage(
  rows: DatabaseFootprintRow[],
  viewer: DashboardViewer,
): DatabaseUsage {
  const byType = new Map<string, DatabaseUsageTile>();
  const byDatabase = new Map<string, DatabaseUsageTile>();
  const byProject = new Map<string, DatabaseUsageTile>();
  const byOrganization = new Map<string, DatabaseUsageTile>();
  const namedGroupings = [byDatabase, byProject, byOrganization];

  for (const row of rows) {
    addRow(byType, row, () => emptyTile(row.dbms, row.dbms, "item", row.dbms));
    if (row.totalBytes <= 0) continue;

    if (!isVisible(row, viewer)) {
      for (const tiles of namedGroupings) {
        addRow(tiles, row, () => emptyTile("hidden", "Not visible to you", "hidden"));
      }
      continue;
    }

    const { projectId, organizationId } = row;
    const projectHref =
      projectId !== null && organizationId === viewer.activeOrganizationId
        ? `/dashboard/projects/${projectId}`
        : null;
    addRow(byDatabase, row, () =>
      emptyTile(
        row.databaseId,
        row.deleted ? `${row.name} (deleted)` : row.name,
        "item",
        row.dbms,
        projectHref && !row.deleted ? `${projectHref}/database/${row.databaseId}` : null,
        projectId === null ? "No project" : `${row.projectName} · ${row.organizationName}`,
      ),
    );

    if (projectId === null || organizationId === null) {
      addRow(byProject, row, () => emptyTile("no-project", "No project", "noProject"));
      addRow(byOrganization, row, () => emptyTile("no-project", "No project", "noProject"));
      continue;
    }
    addRow(byProject, row, () =>
      emptyTile(projectId, row.projectName ?? "", "item", null, projectHref, row.organizationName),
    );
    addRow(byOrganization, row, () =>
      emptyTile(organizationId, row.organizationName ?? "", "item"),
    );
  }

  return {
    type: [...byType.values()].sort(bySizeDescending),
    database: withTopItems(byDatabase),
    project: withTopItems(byProject),
    organization: withTopItems(byOrganization),
  };
}
