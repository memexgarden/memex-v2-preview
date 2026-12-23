import type { WrapperDeps } from "../_shared/wrapper.ts";
import { IN_QUERY_CHUNK_SIZE } from "./migration-constants.ts";
import { chunkValues } from "./value-normalization.ts";

export async function fetchExistingTagIds(
  deps: WrapperDeps,
  userId: string,
  tagIds: string[],
): Promise<Set<string>> {
  if (tagIds.length === 0) return new Set();
  const result = new Set<string>();
  const uniqueIds = [...new Set(tagIds)];
  for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
    const { data, error } = await deps.db
      .from("user_tags")
      .select("id")
      .eq("user_id", userId)
      .in("id", idsChunk);
    if (error) throw error;
    for (const row of data ?? []) {
      result.add(String(row.id));
    }
  }
  return result;
}

export async function fetchExistingLibraryIds(
  deps: WrapperDeps,
  userId: string,
  libraryIds: string[],
): Promise<Set<string>> {
  if (libraryIds.length === 0) return new Set();
  const result = new Set<string>();
  const uniqueIds = [...new Set(libraryIds)];
  for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
    const { data, error } = await deps.db
      .from("user_content_entities")
      .select("id")
      .eq("user_id", userId)
      .in("id", idsChunk);
    if (error) throw error;
    for (const row of data ?? []) {
      result.add(String(row.id));
    }
  }
  return result;
}

export async function fetchExistingContentEntityIds(
  deps: WrapperDeps,
  contentIds: string[],
): Promise<Set<string>> {
  if (contentIds.length === 0) return new Set();
  const result = new Set<string>();
  const uniqueIds = [...new Set(contentIds)];
  for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
    const { data, error } = await deps.db
      .from("content_entities")
      .select("id")
      .in("id", idsChunk);
    if (error) throw error;
    for (const row of data ?? []) {
      result.add(String(row.id));
    }
  }
  return result;
}

export async function fetchExistingLibraryByContentId(
  deps: WrapperDeps,
  userId: string,
  contentIds: string[],
): Promise<Map<string, string>> {
  if (contentIds.length === 0) return new Map();
  const map = new Map<string, string>();
  const uniqueIds = [...new Set(contentIds)];
  for (const idsChunk of chunkValues(uniqueIds, IN_QUERY_CHUNK_SIZE)) {
    const { data, error } = await deps.db
      .from("user_content_entities")
      .select("id,content_id")
      .eq("user_id", userId)
      .in("content_id", idsChunk);
    if (error) throw error;
    for (const row of data ?? []) {
      const contentId = String(row.content_id);
      const libraryId = String(row.id);
      map.set(contentId, libraryId);
    }
  }
  return map;
}
