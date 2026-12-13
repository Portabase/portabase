import type { StorageResult } from "@/features/storages/types";

const SENSITIVE_PARAM = /token|secret|password|signature|api[-_]?key|credential|^(sig|key|code)$|^x-amz-/i;

export function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, "http://placeholder");
    for (const name of new Set(parsed.searchParams.keys())) {
      if (SENSITIVE_PARAM.test(name)) parsed.searchParams.set(name, "[REDACTED]");
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl.split("?")[0];
  }
}

export function summarizeStorageResult(result: StorageResult) {
  return {
    success: result.success,
    provider: result.provider,
    error: result.error,
    notFound: result.notFound,
  };
}
