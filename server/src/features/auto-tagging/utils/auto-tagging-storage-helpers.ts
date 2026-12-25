import type { CommonJson } from "@app/common/features/core/database/database-client-types";

export const BACKFILL_QUEUE_SOURCE = "auto-tagging-backfill";

/** Work that stopped longer ago than this is not resumed at a start. */
export const BACKFILL_RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Rows that one page of a paged read gives, and that one insert takes. */
export const BACKFILL_PAGE_SIZE = 1000;
/**
 * IDs that one `in` filter takes. The database repeats the URL in a header of
 * its answer, and Node refuses headers above 16 KB, which is about 400 IDs.
 */
export const BACKFILL_IN_FILTER_CHUNK_SIZE = 200;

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
