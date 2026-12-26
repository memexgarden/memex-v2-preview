import { Effect } from "effect";
import type { TablesInsert } from "@app/common/features/core/database/database.types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import { requireSearchChunkText } from "@app/common/features/core/utils/search/search-chunk-text";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readByIdsEffect } from "../../core/storage/read-by-ids";
import { attemptSync } from "../../core/utils/attempt";
import { writePostgrestEffect } from "../../core/utils/postgrest-write";

export async function getSearchChunks(
  db: BackendDatabaseClient,
  params: {
    contentEntityId: string;
    searchChunkIds?: string[];
    onlyMissingEmbeddings?: boolean;
    onlyPendingEmbeddings?: boolean;
    ordinalStart?: number;
    ordinalEnd?: number;
  },
): Promise<
  Array<{
    id: string;
    chunk_type: string;
    ordinal: number;
    text: string;
    metadata: CommonJson | null;
    embedding_status: string | null;
    model_version: string | null;
    embedding_updated_at: string | null;
    updated_at: string;
  }>
> {
  const pageSize = 500;
  const buildQuery = () => {
    let query = db
      .from("content_search_chunks")
      .select(
        "id, chunk_type, ordinal, text:chunk_text, metadata, embedding_status, model_version, embedding_updated_at, updated_at",
      )
      .eq("content_entity_id", params.contentEntityId);
    if (params.searchChunkIds) {
      query = query.in("id", params.searchChunkIds);
    }
    if (params.onlyPendingEmbeddings) {
      query = query.eq("embedding_status", "pending");
    }
    if (params.onlyMissingEmbeddings) {
      query = query.or("model_version.is.null,embedding_updated_at.is.null");
    }
    if (params.ordinalStart !== undefined) {
      query = query.gte("ordinal", params.ordinalStart);
    }
    if (params.ordinalEnd !== undefined) {
      query = query.lt("ordinal", params.ordinalEnd);
    }
    return query
      .order("ordinal", { ascending: true })
      .order("id", { ascending: true });
  };

  const rows: Array<{
    id: string;
    chunk_type: string;
    ordinal: number;
    text: string;
    metadata: CommonJson | null;
    embedding_status: string | null;
    model_version: string | null;
    embedding_updated_at: string | null;
    updated_at: string;
  }> = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await buildQuery().range(
      offset,
      offset + pageSize - 1,
    );
    if (error) {
      throw error;
    }
    const page = data ?? [];
    rows.push(
      ...page.map((row) => ({
        ...row,
        text: requireSearchChunkText(row),
      })),
    );
    if (page.length < pageSize) {
      break;
    }
    offset += pageSize;
  }
  return rows;
}

export async function getSearchChunkReferenceRows(
  db: BackendDatabaseClient,
  params: {
    contentEntityId: string;
    strategyKey: string;
    strategyVersion: number;
  },
) {
  const loadPage = async (offset: number) => {
    const { data, error } = await db
      .from("content_search_chunks")
      .select(
        "id, text:chunk_text, ordinal, metadata, anchors:content_search_chunk_anchors(selector:content_entities!content_search_chunk_anchors_selector_content_entity_id_fkey(id, external_id, metadata))",
      )
      .eq("content_entity_id", params.contentEntityId)
      .eq("strategy_key", params.strategyKey)
      .eq("strategy_version", params.strategyVersion)
      .is("metadata->>manual_selector_content_id", null)
      .eq("anchors.role", "primary")
      .order("ordinal", { ascending: true })
      .range(offset, offset + 499);
    if (error) throw error;
    return data ?? [];
  };
  const rows = await loadPage(0);
  let pageLength = rows.length;
  while (pageLength === 500) {
    const page = await loadPage(rows.length);
    rows.push(...page);
    pageLength = page.length;
  }
  return rows.map((row) => ({
    ...row,
    text: requireSearchChunkText(row),
  }));
}

export function getPrimarySearchChunkAnchors(
  db: BackendDatabaseClient,
  searchChunkIds: string[],
): Effect.Effect<
  Array<{ search_chunk_id: string; selector_content_entity_id: string }>,
  unknown
> {
  return readByIdsEffect(searchChunkIds, (batch, signal) =>
    db
      .from("content_search_chunk_anchors")
      .select("search_chunk_id, selector_content_entity_id")
      .in("search_chunk_id", batch)
      .eq("role", "primary")
      .abortSignal(signal),
  );
}

export async function getSearchChunkIdsForSelector(
  db: BackendDatabaseClient,
  selectorId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("content_search_chunk_anchors")
    .select("search_chunk_id")
    .eq("selector_content_entity_id", selectorId);
  if (error) {
    throw error;
  }
  return (data ?? []).map((row) => row.search_chunk_id);
}

export async function getSearchChunkMetadataByIds(
  db: BackendDatabaseClient,
  searchChunkIds: string[],
): Promise<Array<{ id: string; metadata: CommonJson | null }>> {
  const { data, error } = await db
    .from("content_search_chunks")
    .select("id, metadata")
    .in("id", searchChunkIds);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export function getSearchChunkTexts(
  db: BackendDatabaseClient,
  searchChunkIds: string[],
): Effect.Effect<Array<{ id: string; text: string }>, unknown> {
  return readByIdsEffect(searchChunkIds, (ids, signal) =>
    db
      .from("content_search_chunks")
      .select("id, text:chunk_text")
      .in("id", ids)
      .abortSignal(signal),
  ).pipe(
    Effect.flatMap((rows) =>
      attemptSync(() =>
        rows.map((row) => ({ id: row.id, text: requireSearchChunkText(row) })),
      ),
    ),
  );
}

export async function deleteSearchChunks(
  db: BackendDatabaseClient,
  searchChunkIds: string[],
): Promise<void> {
  const { error } = await db
    .from("content_search_chunks")
    .delete()
    .in("id", searchChunkIds);
  if (error) {
    throw error;
  }
}

export async function upsertManualSelectorSearchChunk(
  db: BackendDatabaseClient,
  params: {
    searchChunk: TablesInsert<"content_search_chunks">;
    anchor: TablesInsert<"content_search_chunk_anchors">;
  },
): Promise<void> {
  const { error: chunkError } = await db
    .from("content_search_chunks")
    .upsert(params.searchChunk, { onConflict: "id" });
  if (chunkError) {
    throw chunkError;
  }

  const { error: anchorError } = await db
    .from("content_search_chunk_anchors")
    .upsert(params.anchor, {
      onConflict: "search_chunk_id,selector_content_entity_id",
    });
  if (anchorError) {
    throw anchorError;
  }
}

export async function persistContentIndexChunkBatch(
  db: BackendDatabaseClient,
  params: {
    parentContentEntityId: string;
    userId?: string | null;
    selectorRows: CommonJson;
    relationshipRows: CommonJson;
    searchChunkRows: CommonJson;
    anchorRows: CommonJson;
    embeddingJobs: CommonJson;
  },
): Promise<void> {
  const { error } = await db.rpc("persist_content_index_chunk_batch", {
    p_parent_content_entity_id: params.parentContentEntityId,
    // The SQL function accepts null for work without a user; the
    // generated argument types cannot express a nullable argument.
    p_user_id: (params.userId ?? null) as string,
    p_selector_rows: params.selectorRows,
    p_relationship_rows: params.relationshipRows,
    p_search_chunk_rows: params.searchChunkRows,
    p_anchor_rows: params.anchorRows,
    p_embedding_jobs: params.embeddingJobs,
    // Chunk readers read the whole text through chunk_text, so a
    // chunk may be stored as its context alone.
    p_store_context_only: true,
  });
  if (error) {
    throw error;
  }
}

export async function cleanupStaleContentIndexRows(
  db: BackendDatabaseClient,
  params: {
    parentContentEntityId: string;
    keepSearchChunkIds: string[];
    keepSelectorContentIds: string[];
    pruneStaleSelectorRows: boolean;
  },
): Promise<void> {
  const { error } = await db.rpc("cleanup_stale_content_index_rows", {
    p_parent_content_entity_id: params.parentContentEntityId,
    p_keep_search_chunk_ids: params.keepSearchChunkIds,
    p_keep_selector_content_ids: params.keepSelectorContentIds,
    p_prune_stale_selector_rows: params.pruneStaleSelectorRows,
  });
  if (error) {
    throw error;
  }
}

const INDEX_SELECTOR_CONTENT_BATCH_SIZE = 100;

/**
 * Deletes the selectors that indexing made from the title and text of content.
 * Finds them by the content ID that indexing gave them, so it works after the
 * content and its links are gone. Content with an external ID from its source
 * can share its selectors with content of other users, so they stay.
 */
export function deleteContentIndexSelectors(
  db: BackendDatabaseClient,
  contentIds: string[],
): Effect.Effect<void, unknown> {
  return Effect.forEach(
    chunkArray(contentIds, INDEX_SELECTOR_CONTENT_BATCH_SIZE),
    (externalIds) =>
      writePostgrestEffect(() =>
        db
          .from("content_entities")
          .delete()
          .eq("type", "selector")
          .is("user_id", null)
          .in("external_id", externalIds)
          .in("metadata->>selector_type", [
            "text_chunk",
            "transcript_chunk",
            "image_description",
            "summary",
            "title",
          ]),
      ),
    { discard: true },
  );
}

export async function hasPriorContentIndexRows(
  db: BackendDatabaseClient,
  params: {
    parentContentEntityId: string;
    pruneStaleSelectorRows: boolean;
  },
): Promise<boolean> {
  const { data, error } = await db.rpc("has_prior_content_index_rows", {
    p_parent_content_entity_id: params.parentContentEntityId,
    p_prune_stale_selector_rows: params.pruneStaleSelectorRows,
  });
  if (error) throw error;
  return data === true;
}
