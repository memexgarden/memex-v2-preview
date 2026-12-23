import type { BackendDatabaseClient } from "../../core/database/database";

export async function clearSearchChunkEmbeddingsForEntityIds(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Promise<void> {
  const { error } = await db
    .from("content_search_chunks")
    .update({
      model_version: null,
      embedding_updated_at: null,
    })
    .in("content_entity_id", contentEntityIds);
  if (error) {
    throw error;
  }
}

export async function clearSearchChunkEmbeddingsForChunkIds(
  db: BackendDatabaseClient,
  searchChunkIds: string[],
): Promise<void> {
  const { error } = await db
    .from("content_search_chunks")
    .update({
      model_version: null,
      embedding_updated_at: null,
    })
    .in("id", searchChunkIds);
  if (error) {
    throw error;
  }
}

export async function updateSearchChunkEmbedding(
  db: BackendDatabaseClient,
  params: {
    searchChunkId: string;
    modelVersion: string;
    sourceText: string;
  },
): Promise<boolean> {
  const { data, error } = await db.rpc("store_search_chunk_embedding", {
    p_chunk_id: params.searchChunkId,
    p_model_version: params.modelVersion,
    p_source_text: params.sourceText,
  });
  if (error) {
    throw error;
  }
  return data === true;
}

export async function writeMissingSearchChunkEmbedding(
  db: BackendDatabaseClient,
  params: {
    searchChunkId: string;
    contentEntityId: string;
    embedding: string;
    modelVersion: string;
    updatedAt: string;
    sourceText?: string;
  },
): Promise<boolean> {
  const { data, error } = await db.rpc("write_missing_search_chunk_embedding", {
    p_search_chunk_id: params.searchChunkId,
    p_content_entity_id: params.contentEntityId,
    p_embedding: params.embedding,
    p_model_version: params.modelVersion,
    p_updated_at: params.updatedAt,
    p_source_text: params.sourceText,
  });
  if (error) {
    throw error;
  }
  return data === true;
}

export async function failSearchChunkEmbeddings(
  db: BackendDatabaseClient,
  params: {
    chunkIds: string[];
    errorMessage: string;
  },
): Promise<void> {
  const chunkIds = [...new Set(params.chunkIds)].filter(Boolean);
  if (chunkIds.length === 0) return;
  const { error } = await db.rpc("fail_search_chunk_embeddings", {
    p_chunk_ids: chunkIds,
    p_error: params.errorMessage,
  });
  if (error) {
    throw error;
  }
}

export async function skipSearchChunkEmbeddings(
  db: BackendDatabaseClient,
  params: {
    chunkIds: string[];
    reason: string;
  },
): Promise<void> {
  const chunkIds = [...new Set(params.chunkIds)].filter(Boolean);
  if (chunkIds.length === 0) return;
  const { error } = await db.rpc("skip_search_chunk_embeddings", {
    p_chunk_ids: chunkIds,
    p_reason: params.reason,
  });
  if (error) {
    throw error;
  }
}

export async function getSearchChunkIdsMissingEmbeddings(
  db: BackendDatabaseClient,
  searchChunkIds: string[],
): Promise<string[]> {
  if (searchChunkIds.length === 0) return [];
  const { data, error } = await db
    .from("content_search_chunks")
    .select("id")
    .in("id", searchChunkIds)
    .is("model_version", null);
  if (error) throw error;
  return (data ?? []).map((row) => row.id);
}

export async function getRecentSearchChunkEmbeddingRows(
  db: BackendDatabaseClient,
  contentEntityIds: string[],
): Promise<
  Array<{
    content_entity_id: string;
    embedding_updated_at: string | null;
  }>
> {
  const { data, error } = await db
    .from("content_search_chunks")
    .select("content_entity_id, embedding_updated_at")
    .in("content_entity_id", contentEntityIds)
    .not("model_version", "is", null);
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function listEntitiesWithPendingSearchChunkEmbeddings(
  db: BackendDatabaseClient,
): Promise<Array<{ entityId: string; userId: string | null }>> {
  const pageSize = 500;
  const userIdByEntityId = new Map<string, string | null>();
  let offset = 0;
  for (;;) {
    const { data, error } = await db
      .from("content_search_chunks")
      .select("content_entity_id, embedding_user_id")
      .eq("embedding_status", "pending")
      .or("model_version.is.null,embedding_updated_at.is.null")
      .order("content_entity_id", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    for (const row of page) {
      if (!userIdByEntityId.has(row.content_entity_id)) {
        userIdByEntityId.set(
          row.content_entity_id,
          row.embedding_user_id ?? null,
        );
      }
    }
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  return [...userIdByEntityId.entries()].map(([entityId, userId]) => ({
    entityId,
    userId,
  }));
}

export async function deferPendingSearchChunkEmbeddings(
  db: BackendDatabaseClient,
  params: {
    contentEntityId: string;
    searchChunkIds: string[];
    nextRetryAt: string;
  },
): Promise<void> {
  if (params.searchChunkIds.length === 0) {
    return;
  }

  const { error } = await db
    .from("content_search_chunks")
    .update({ embedding_next_retry_at: params.nextRetryAt })
    .eq("content_entity_id", params.contentEntityId)
    .in("id", params.searchChunkIds)
    .eq("embedding_status", "pending");

  if (error) {
    throw error;
  }
}
