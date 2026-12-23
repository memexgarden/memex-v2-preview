import type { CommonJson } from "@app/common/features/core/database/database-client-types";

/** Rows that one page of a paged read gives, and that one insert takes. */
export const BACKFILL_PAGE_SIZE = 1000;
/** IDs that one `in` filter takes. */
export const BACKFILL_IN_FILTER_CHUNK_SIZE = 500;

export function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

export function toCommonJson(value: unknown): CommonJson {
  return value as CommonJson;
}

export function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function normalizeStringIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0))];
}

export function pickContentTitle(params: {
  metadata: Record<string, unknown>;
  contentType: string;
}): string {
  for (const key of ["title", "name", "pageTitle", "sourceTitle"]) {
    const value = params.metadata[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  for (const key of ["url", "source_url", "canonicalUrl"]) {
    const value = params.metadata[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return `${params.contentType || "Saved"} content`;
}
