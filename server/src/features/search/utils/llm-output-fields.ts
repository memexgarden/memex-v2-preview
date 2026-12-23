import type { ContentEntity } from "@app/common/features/page-interactions/types";

export type MaybeContentEntity = ContentEntity & {
  created_at?: number | string;
  description?: string;
  external_id?: string;
  html?: string;
  image_description?: string;
  metadata?: Record<string, unknown>;
  original_url?: string;
  quote?: string;
  start_time?: number;
  end_time?: number;
  target_id?: string;
  text?: string;
  title?: string;
  url?: string;
};

export function toTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function resolveCreatedAt(createdAt: unknown): string | null {
  if (typeof createdAt === "number" && Number.isFinite(createdAt)) {
    return new Date(createdAt).toISOString();
  }
  if (typeof createdAt === "string" && createdAt.trim().length > 0) {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return null;
}

export function getEntityRecord(entity: unknown): Record<string, unknown> {
  return entity as unknown as Record<string, unknown>;
}

export function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const value of values) {
    const normalized = value.trim();
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    deduped.push(normalized);
  }

  return deduped;
}
