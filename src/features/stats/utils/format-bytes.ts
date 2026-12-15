import {formatBytes as formatByteSize} from "@/utils/text";

export function formatBytes(bytes: number | null | undefined): string {
  return formatByteSize(bytes ?? 0);
}

export function getByteUnit(maxBytes: number): "GB" | "MB" {
  return maxBytes >= 1_073_741_824 ? "GB" : "MB";
}

export function bytesToUnit(bytes: number, unit: "GB" | "MB"): number {
  return unit === "GB" ? bytes / 1_073_741_824 : bytes / 1_048_576;
}
