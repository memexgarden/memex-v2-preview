import type { TablesInsert } from "@app/common/features/core/database/database.types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type { BackendDatabaseClient } from "../../core/database/database";
import type { SearchRewriteCacheRow } from "./types";

export async function getValidRewriteCacheEntry(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    cacheKey: string;
    nowIso: string;
  },
): Promise<Pick<
  SearchRewriteCacheRow,
  "rewrite_result" | "expires_at"
> | null> {
  const { data, error } = await db
    .from("search_rewrite_cache")
    .select("rewrite_result, expires_at")
    .eq("user_id", params.userId)
    .eq("cache_key", params.cacheKey)
    .gt("expires_at", params.nowIso)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

export async function upsertRewriteCacheEntry(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    cacheKey: string;
    normalizedQuery: string;
    searchMode: string;
    plannerContext: CommonJson;
    pipelineFingerprint: string;
    rewriteResult: CommonJson;
    expiresAt: string;
    nowIso: string;
  },
): Promise<void> {
  const entry: TablesInsert<"search_rewrite_cache"> = {
    user_id: params.userId,
    cache_key: params.cacheKey,
    normalized_query: params.normalizedQuery,
    search_mode: params.searchMode,
    planner_context: params.plannerContext,
    pipeline_fingerprint: params.pipelineFingerprint,
    rewrite_result: params.rewriteResult,
    expires_at: params.expiresAt,
    updated_at: params.nowIso,
    last_used_at: params.nowIso,
  };
  const { error } = await db
    .from("search_rewrite_cache")
    .upsert(entry, { onConflict: "user_id,cache_key" });

  if (error) {
    throw error;
  }
}

/**
 * Returns the cached query embedding for a user, model, and normalized
 * query hash using the primary key index on search_query_embeddings.
 */
export async function getSearchQueryEmbedding(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    model: string;
    queryHash: string;
    nowIso: string;
  },
): Promise<number[] | undefined> {
  const { data, error } = await db
    .from("search_query_embeddings")
    .select("embedding")
    .eq("user_id", params.userId)
    .eq("model", params.model)
    .eq("query_hash", params.queryHash)
    .gt("expires_at", params.nowIso)
    .maybeSingle();

  if (error) {
    throw error;
  }

  const embedding = data?.embedding;
  return Array.isArray(embedding) &&
    embedding.every((value) => typeof value === "number")
    ? embedding
    : undefined;
}

export async function upsertSearchQueryEmbedding(
  db: BackendDatabaseClient,
  params: {
    userId: string;
    model: string;
    queryHash: string;
    embedding: number[];
    expiresAt: string;
    nowIso: string;
  },
): Promise<void> {
  const entry: TablesInsert<"search_query_embeddings"> = {
    user_id: params.userId,
    model: params.model,
    query_hash: params.queryHash,
    embedding: params.embedding,
    last_used_at: params.nowIso,
    expires_at: params.expiresAt,
  };
  const { error } = await db
    .from("search_query_embeddings")
    .upsert(entry, { onConflict: "user_id,model,query_hash" });

  if (error) {
    throw error;
  }
}
