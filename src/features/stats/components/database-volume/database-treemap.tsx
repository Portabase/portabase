"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Treemap, ResponsiveContainer } from "recharts";
import { Database, SquareArrowOutUpRight } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getDbmsColor } from "@/features/stats/utils/dbms-colors";
import { formatBytes } from "@/features/stats/utils/format-bytes";
import type {
  DatabaseUsage,
  DatabaseUsageGrouping,
  DatabaseUsageTile,
} from "@/features/stats/utils/database-usage";
import { InfoTooltip } from "@/features/stats/components/info-tooltip";
import { DatabaseTreemapInfo } from "./database-treemap.info";

type Props = {
  data: DatabaseUsage;
  showOrganization: boolean;
};

type TreemapItem = Omit<DatabaseUsageTile, "key"> & {
  tileKey: string;
  size: number;
  fill: string;
};

const GROUPING_LABELS: Record<DatabaseUsageGrouping, string> = {
  type: "By type",
  database: "By database",
  project: "By project",
  organization: "By organization",
};

const GROUPING_SUBTITLES: Record<DatabaseUsageGrouping, string> = {
  type: "Backup footprint by engine",
  database: "Backup footprint by database",
  project: "Backup footprint by project",
  organization: "Backup footprint by organization",
};

const MIN_AREA_SHARE = 0.03;
const NEUTRAL_FILL = "#94a3b8";
const ITEM_FILL = "var(--primary)";

function tileFill(tile: DatabaseUsageTile, grouping: DatabaseUsageGrouping) {
  if (tile.kind !== "item") return NEUTRAL_FILL;
  if (grouping === "project" || grouping === "organization") return ITEM_FILL;
  return getDbmsColor(tile.dbms ?? "");
}

function pluralize(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function TileDetails({ tile }: { tile: TreemapItem }) {
  return (
    <div className="rounded-lg border bg-background px-3 py-2 shadow-md text-xs max-w-64">
      {tile.href ? (
        <Link
          href={tile.href}
          className="flex items-center gap-1 min-w-0 font-semibold text-black dark:text-white hover:underline"
        >
          <span className="min-w-0 break-words">{tile.label}</span>
          <SquareArrowOutUpRight className="shrink-0" size={12} />
        </Link>
      ) : (
        <p className="break-words font-semibold text-black dark:text-white">{tile.label}</p>
      )}
      {tile.detail && <p className="break-words text-muted-foreground">{tile.detail}</p>}
      <p className="text-muted-foreground">{formatBytes(tile.totalBytes)}</p>
      <p className="text-muted-foreground">{pluralize(tile.databaseCount, "database")}</p>
      <p className="text-muted-foreground">{pluralize(tile.backupCount, "backup")}</p>
    </div>
  );
}

type TileShapeProps = Partial<TreemapItem> & {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  depth?: number;
  isMobile: boolean;
  onNavigate: (href: string) => void;
};

function TileShape(props: TileShapeProps) {
  const { x = 0, y = 0, width = 0, height = 0, depth, isMobile, onNavigate } = props;
  if (depth === 0 || props.tileKey === undefined) return null;
  const tile = props as TreemapItem;
  const href = tile.href;
  const showLabel = width >= 40 && height >= 30;

  const button = (
    <button
      type="button"
      aria-label={[tile.label, tile.detail, formatBytes(tile.totalBytes)].filter(Boolean).join(", ")}
      className={cn(
        "flex h-full w-full flex-col items-center justify-center overflow-hidden rounded px-1 text-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        href ? "cursor-pointer" : "cursor-default",
      )}
      style={{ backgroundColor: tile.fill }}
      onClick={isMobile || !href ? undefined : () => onNavigate(href)}
    >
      {showLabel && (
        <>
          <span className="w-full truncate text-center text-xs font-semibold">{tile.label}</span>
          <span className="w-full truncate text-center text-[10px] opacity-85">
            {formatBytes(tile.totalBytes)}
          </span>
        </>
      )}
    </button>
  );

  return (
    <foreignObject x={x} y={y} width={width} height={height}>
      {isMobile ? (
        <Popover>
          <PopoverTrigger asChild>{button}</PopoverTrigger>
          <PopoverContent side="top" className="w-auto border-0 bg-transparent p-0 shadow-none">
            <TileDetails tile={tile} />
          </PopoverContent>
        </Popover>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent side="top" className="border-0 bg-transparent p-0 shadow-none">
            <TileDetails tile={tile} />
          </TooltipContent>
        </Tooltip>
      )}
    </foreignObject>
  );
}

export function DatabaseTreemap({ data, showOrganization }: Props) {
  const isMobile = useIsMobile();
  const router = useRouter();
  const [chosenGrouping, setChosenGrouping] = useState<DatabaseUsageGrouping>("type");
  const groupings = (Object.keys(GROUPING_LABELS) as DatabaseUsageGrouping[]).filter(
    (grouping) => grouping !== "organization" || showOrganization,
  );
  const grouping = groupings.includes(chosenGrouping) ? chosenGrouping : "type";

  const tiles = data[grouping];
  const grandTotal = tiles.reduce((sum, tile) => sum + tile.totalBytes, 0);
  const areaFloor = grandTotal * MIN_AREA_SHARE;
  const treeData: TreemapItem[] = tiles.map(({ key, ...tile }) => ({
    ...tile,
    tileKey: key,
    size: Math.max(tile.totalBytes, areaFloor, 1),
    fill: tileFill({ key, ...tile }, grouping),
  }));
  const legendItems =
    grouping === "type" || grouping === "database"
      ? [...new Set(tiles.filter((tile) => tile.kind === "item").map((tile) => tile.dbms ?? ""))]
      : [];

  return (
    <Card className="w-full">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-x-3 gap-y-2 pb-2">
        <div className="min-w-40 flex-1">
          <div className="flex items-center gap-1.5">
            <CardTitle className="truncate text-sm font-medium">Database usage</CardTitle>
            <InfoTooltip content={<DatabaseTreemapInfo />} />
          </div>
          <p className="text-xs text-muted-foreground">{GROUPING_SUBTITLES[grouping]}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {treeData.length > 0 && (
            <span className="text-sm font-semibold tabular-nums">{formatBytes(grandTotal)}</span>
          )}
          <Select
            value={grouping}
            onValueChange={(value) => setChosenGrouping(value as DatabaseUsageGrouping)}
          >
            <SelectTrigger className="h-7 w-35 text-xs" aria-label="Group database usage by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {groupings.map((option) => (
                <SelectItem key={option} value={option} className="text-xs">
                  {GROUPING_LABELS[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      {treeData.length === 0 ? (
        <CardContent className="flex flex-col items-center justify-center h-40 gap-2">
          <Database className="h-8 w-8 text-muted-foreground/40" />
          <p className="text-sm font-medium text-muted-foreground">No database data</p>
          <p className="text-xs text-muted-foreground/60">
            Database usage appears once backups complete
          </p>
        </CardContent>
      ) : (
        <CardContent className="pb-4">
          <TooltipProvider delayDuration={100}>
            <ResponsiveContainer width="100%" height={220}>
              <Treemap
                data={treeData}
                dataKey="size"
                nodeGap={6}
                isAnimationActive={false}
                content={<TileShape isMobile={isMobile} onNavigate={router.push} />}
              />
            </ResponsiveContainer>
          </TooltipProvider>
          {legendItems.length > 0 && (
            <div className="flex flex-wrap gap-3 mt-3">
              {legendItems.map((dbms) => (
                <div key={dbms} className="flex items-center gap-1.5 text-xs capitalize">
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: getDbmsColor(dbms) }}
                  />
                  {dbms}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
