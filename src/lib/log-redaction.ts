import type { StorageResult } from "@/features/storages/types";

const SENSITIVE_PARAM = /^(token|signature|sig|key|secret|password|code|x-amz-.*)$/i;

export function redactUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl, "http://placeholder");
  for (const name of [...parsed.searchParams.keys()]) {
    if (SENSITIVE_PARAM.test(name)) parsed.searchParams.set(name, "[REDACTED]");
  }
  return `${parsed.pathname}${parsed.search}`;
}

export function summarizeStorageResult(result: StorageResult) {
  return {
    success: result.success,
    provider: result.provider,
    error: result.error,
    notFound: result.notFound,
  };
}
