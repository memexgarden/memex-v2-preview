import { validate as isUuid } from "uuid";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import { type LegacyLibraryLookup, legacyLookupKey } from "./index-helpers";
import {
  normalizeLegacyImageReferenceId,
  normalizeLegacyReferenceId,
  parseLegacyImageIdentifier,
} from "./legacy-images.ts";
import { IN_QUERY_CHUNK_SIZE } from "./migration-constants.ts";
import { chunkValues } from "./value-normalization.ts";

export function selectorTargetTypeHint(
  selectorType: string,
): string | undefined {
  if (
    selectorType === "youtube-segment" ||
    selectorType === "youtube-screenshot" ||
    selectorType === "youtube-range-selector"
  ) {
    return "youtube";
  }
  if (selectorType === "text-selector" || selectorType === "page-segment") {
    return "web";
  }
  if (selectorType === "image") {
    return "image";
  }
  return undefined;
}

export function resolveLibraryIdFromLegacyLookup(
  lookup: Map<string, string>,
  entry: LegacyLibraryLookup,
): string | null {
  return (
    lookup.get(legacyLookupKey(entry)) ??
    lookup.get(legacyLookupKey({ legacyId: entry.legacyId })) ??
    null
  );
}

export function selectorTypeFromRaw(
  selectorObj: Record<string, unknown>,
): string {
  return (
    (typeof selectorObj.type === "string" && selectorObj.type) ||
    (typeof selectorObj.selectorType === "string" &&
      selectorObj.selectorType) ||
    (typeof selectorObj.selector_type === "string" &&
      selectorObj.selector_type) ||
    "text-selector"
  );
}

export function selectorTargetLegacyIdFromRaw(
  selectorObj: Record<string, unknown>,
  fallbackLegacyId?: string,
): string | null {
  const normalized = normalizeLegacyReferenceId(
    (typeof selectorObj.contentId === "string" && selectorObj.contentId) ||
      (typeof selectorObj.content_id === "string" && selectorObj.content_id) ||
      (typeof selectorObj.targetId === "string" && selectorObj.targetId) ||
      (typeof selectorObj.target_id === "string" && selectorObj.target_id) ||
      (fallbackLegacyId ?? ""),
  );
  if (!normalized) {
    return null;
  }
  const selectorType = selectorTypeFromRaw(selectorObj);
  if (selectorType === "image") {
    return parseLegacyImageIdentifier(normalized).legacyId;
  }
  return normalized;
}

export function selectorImageLegacyIdFromRaw(
  selectorObj: Record<string, unknown>,
): string | null {
  const imageCandidate =
    (typeof selectorObj.imageId === "string" && selectorObj.imageId) ||
    (typeof selectorObj.image_id === "string" && selectorObj.image_id) ||
    (typeof selectorObj.image === "string" && selectorObj.image) ||
    null;
  return normalizeLegacyImageReferenceId(imageCandidate);
}

export async function resolveLibraryIdsForLegacyEntries(
  deps: WrapperDeps,
  userId: string,
  entries: LegacyLibraryLookup[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const normalizedEntries = entries
    .filter(
      (entry) =>
        typeof entry.legacyId === "string" && entry.legacyId.trim() !== "",
    )
    .map((entry) => ({
      legacyId: entry.legacyId.trim(),
      typeHint: entry.typeHint?.trim() || undefined,
    }));
  if (normalizedEntries.length === 0) {
    return result;
  }

  const uniqueEntries = [
    ...new Map(
      normalizedEntries.map((entry) => [legacyLookupKey(entry), entry]),
    ).values(),
  ];
  const legacyIds = [...new Set(uniqueEntries.map((entry) => entry.legacyId))];
  const uuidLegacyIds = legacyIds.filter((legacyId) => isUuid(legacyId));
  const directLibraryIdByLegacyId = new Map<string, string>();

  if (uuidLegacyIds.length > 0) {
    for (const idsChunk of chunkValues(uuidLegacyIds, IN_QUERY_CHUNK_SIZE)) {
      const { data, error } = await deps.db
        .from("user_content_entities")
        .select("id")
        .eq("user_id", userId)
        .in("id", idsChunk);
      if (error) throw error;
      for (const row of data ?? []) {
        const libraryId = String(row.id);
        directLibraryIdByLegacyId.set(libraryId, libraryId);
      }
    }
  }

  if (uuidLegacyIds.length > 0) {
    for (const idsChunk of chunkValues(uuidLegacyIds, IN_QUERY_CHUNK_SIZE)) {
      const { data, error } = await deps.db
        .from("user_content_entities")
        .select("id,content_id")
        .eq("user_id", userId)
        .in("content_id", idsChunk);
      if (error) throw error;
      for (const row of data ?? []) {
        directLibraryIdByLegacyId.set(String(row.content_id), String(row.id));
      }
    }
  }

  const contentRows: Array<{
    id: string;
    external_id: string;
    type: string;
  }> = [];
  for (const idsChunk of chunkValues(legacyIds, IN_QUERY_CHUNK_SIZE)) {
    const { data, error } = await deps.db
      .from("content_entities")
      .select("id,external_id,type")
      .in("external_id", idsChunk);
    if (error) throw error;
    for (const row of data ?? []) {
      if (!row.external_id || !row.type) continue;
      contentRows.push({
        id: String(row.id),
        external_id: String(row.external_id),
        type: String(row.type),
      });
    }
  }

  const contentIds = [...new Set(contentRows.map((row) => row.id))];
  const libraryIdByContentId = new Map<string, string>();
  for (const idsChunk of chunkValues(contentIds, IN_QUERY_CHUNK_SIZE)) {
    const { data, error } = await deps.db
      .from("user_content_entities")
      .select("id,content_id")
      .eq("user_id", userId)
      .in("content_id", idsChunk);
    if (error) throw error;
    for (const row of data ?? []) {
      libraryIdByContentId.set(String(row.content_id), String(row.id));
    }
  }

  const contentRowsByExternalId = new Map<
    string,
    Array<{ id: string; type: string }>
  >();
  for (const row of contentRows) {
    const list = contentRowsByExternalId.get(row.external_id) ?? [];
    list.push({ id: row.id, type: row.type });
    contentRowsByExternalId.set(row.external_id, list);
  }

  for (const entry of uniqueEntries) {
    const directLibraryId = directLibraryIdByLegacyId.get(entry.legacyId);
    if (directLibraryId) {
      result.set(legacyLookupKey(entry), directLibraryId);
      continue;
    }
    const candidates = contentRowsByExternalId.get(entry.legacyId) ?? [];
    const matchingByType = entry.typeHint
      ? candidates.filter((candidate) => candidate.type === entry.typeHint)
      : candidates;
    const orderedCandidates =
      matchingByType.length > 0 ? matchingByType : candidates;
    const chosen = orderedCandidates.find((candidate) =>
      libraryIdByContentId.has(candidate.id),
    );
    if (!chosen) continue;
    const libraryId = libraryIdByContentId.get(chosen.id);
    if (libraryId) {
      result.set(legacyLookupKey(entry), libraryId);
    }
  }

  return result;
}

// Page HTML and transcripts are stored in object storage; the written
// metadata keeps only their references.
export async function offloadContentRowBodies(
  deps: WrapperDeps,
  rows: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const offloadedRows: Record<string, unknown>[] = [];
  for (const row of rows) {
    const metadata = row.metadata;
    offloadedRows.push(
      metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? {
            ...row,
            metadata: await deps.storage.contentBodies.offloadMetadataBodies(
              String(row.id),
              metadata as Record<string, unknown>,
            ),
          }
        : row,
    );
  }
  return offloadedRows;
}

export async function filterNewContentRowsById(
  deps: WrapperDeps,
  rows: Record<string, unknown>[],
): Promise<{
  rowsToUpsert: Record<string, unknown>[];
  skippedExistingIds: string[];
}> {
  if (rows.length === 0) {
    return { rowsToUpsert: [], skippedExistingIds: [] };
  }

  const ids = [
    ...new Set(
      rows
        .map((row) => row.id)
        .filter(
          (id): id is string => typeof id === "string" && id.trim() !== "",
        ),
    ),
  ];
  if (ids.length === 0) {
    return { rowsToUpsert: rows, skippedExistingIds: [] };
  }

  const existingById = new Map<
    string,
    {
      id: string;
      type: string | null;
      external_id: string | null;
      user_id: string | null;
    }
  >();
  for (const idsChunk of chunkValues(ids, IN_QUERY_CHUNK_SIZE)) {
    const { data, error } = await deps.db
      .from("content_entities")
      .select("id,type,external_id,user_id")
      .in("id", idsChunk);
    if (error) throw error;
    for (const row of data ?? []) {
      if (row.id) {
        existingById.set(String(row.id), {
          id: String(row.id),
          type: typeof row.type === "string" ? row.type : null,
          external_id:
            typeof row.external_id === "string" ? row.external_id : null,
          user_id: typeof row.user_id === "string" ? row.user_id : null,
        });
      }
    }
  }

  if (existingById.size === 0) {
    return { rowsToUpsert: rows, skippedExistingIds: [] };
  }

  const normalizeNullableString = (value: unknown): string | null =>
    typeof value === "string" && value.trim() !== "" ? value : null;

  const isSameIdentity = (
    existing: {
      type: string | null;
      external_id: string | null;
      user_id: string | null;
    },
    incoming: Record<string, unknown>,
  ): boolean => {
    const incomingType = normalizeNullableString(incoming.type);
    const incomingExternalId = normalizeNullableString(incoming.external_id);
    const incomingUserId = normalizeNullableString(incoming.user_id);

    if (!existing.type || !incomingType || existing.type !== incomingType) {
      return false;
    }
    if (
      existing.external_id != null &&
      incomingExternalId != null &&
      existing.external_id !== incomingExternalId
    ) {
      return false;
    }
    if (existing.user_id !== incomingUserId) {
      return false;
    }
    return true;
  };

  const skippedExistingIds = new Set<string>();
  const rowsToUpsert = rows.filter((row) => {
    const id = row.id;
    if (typeof id !== "string") {
      return true;
    }
    const existing = existingById.get(id);
    if (!existing) {
      return true;
    }
    const keepForUpdate = isSameIdentity(existing, row);
    if (!keepForUpdate) {
      skippedExistingIds.add(id);
    }
    return keepForUpdate;
  });
  return {
    rowsToUpsert,
    skippedExistingIds: [...skippedExistingIds],
  };
}

export function dedupeReferencePairs<
  T extends {
    source_library_id: string;
    target_library_id: string;
  },
>(rows: T[]): T[] {
  const seen = new Set<string>();
  const deduped: T[] = [];
  for (const row of rows) {
    const key = `${row.source_library_id}|${row.target_library_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }
  return deduped;
}

export function isUserContentEntityUserContentConflict(
  error: {
    message?: string;
  } | null,
): boolean {
  return Boolean(
    error?.message?.includes("user_content_entities_user_id_content_id_key"),
  );
}
