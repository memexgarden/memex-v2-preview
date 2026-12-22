import type { Tables } from "@app/common/features/core/database/database.types";
import type { BackendDatabaseClient } from "../../core/database/database";

export async function deletePdfEmbeddingJobs(
  db: BackendDatabaseClient,
  entityId: string,
): Promise<void> {
  const { error } = await db
    .from("pdf_embedding_jobs")
    .delete()
    .eq("entity_id", entityId);
  if (error) {
    throw error;
  }
}

export async function createPdfEmbeddingJobs(
  db: BackendDatabaseClient,
  rows: Array<{
    entity_id: string;
    user_id: string | null;
    chunk_index_start: number;
    batch_limit: number;
    status: "pending";
    attempts: number;
    max_attempts: number;
  }>,
): Promise<Array<{ id: string }>> {
  const { data, error } = await db
    .from("pdf_embedding_jobs")
    .insert(rows)
    .select("id");
  if (error) {
    throw error;
  }
  return data ?? [];
}

export async function getPdfEmbeddingJob(
  db: BackendDatabaseClient,
  jobId: string,
): Promise<{
  id: string;
  entity_id: string;
  user_id: string | null;
  chunk_index_start: number;
  batch_limit: number;
  status: string;
  attempts: number;
  max_attempts: number;
} | null> {
  const { data, error } = await db
    .from("pdf_embedding_jobs")
    .select(
      "id, entity_id, user_id, chunk_index_start, batch_limit, status, attempts, max_attempts",
    )
    .eq("id", jobId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

export async function updatePdfEmbeddingJob(
  db: BackendDatabaseClient,
  params: {
    jobId: string;
    patch: {
      status?: string;
      attempts?: number;
      started_at?: string | null;
      finished_at?: string | null;
      last_error?: string | null;
      next_retry_at?: string | null;
    };
  },
): Promise<void> {
  const { error } = await db
    .from("pdf_embedding_jobs")
    .update(params.patch)
    .eq("id", params.jobId);
  if (error) {
    throw error;
  }
}

export async function getPdfDocumentPages(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<
  Array<{
    page_number: number;
    text: string | null;
  }>
> {
  const pageSize = 1000;
  const pages: Array<
    Pick<Tables<"pdf_document_pages">, "page_number" | "text">
  > = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("pdf_document_pages")
      .select("page_number, text")
      .eq("content_entity_id", contentEntityId)
      .order("page_number", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = data ?? [];
    pages.push(...rows);
    if (rows.length < pageSize) break;
  }
  return pages;
}

export async function countPdfDocumentPages(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<number> {
  const { count, error } = await db
    .from("pdf_document_pages")
    .select("id", { count: "exact", head: true })
    .eq("content_entity_id", contentEntityId);
  if (error) {
    throw error;
  }
  return count ?? 0;
}

export async function enqueueNamedEntityIndexingJob(
  db: BackendDatabaseClient,
  params: {
    entityId: string;
    userId: string;
    indexingGenerationId: string;
    maxAttempts: number;
  },
): Promise<void> {
  const { error } = await db.rpc("enqueue_named_entity_indexing_job", {
    p_entity_id: params.entityId,
    p_user_id: params.userId,
    p_indexing_generation_id: params.indexingGenerationId,
    p_max_attempts: params.maxAttempts,
  });
  if (error) {
    throw error;
  }
}

export async function getContentEmbeddingQueueSummary(
  db: BackendDatabaseClient,
  params: { entityId: string },
) {
  const { data, error } = await db.rpc("get_content_embedding_queue_summary", {
    p_entity_id: params.entityId,
  });
  if (error) throw error;
  const summary = data?.[0];
  if (!summary) throw new Error("Embedding queue summary was not returned");
  return summary;
}

export async function listUnfinishedContentIndexingRequests(
  db: BackendDatabaseClient,
  params: {
    updatedSince: string;
    excludedSource: string;
    excludedSourcePattern: string;
  },
): Promise<
  Array<{
    id: string;
    content_entity_id: string;
    content_type: string | null;
    user_id: string | null;
    created_at: string;
  }>
> {
  const pageSize = 500;
  const byId = new Map<
    string,
    {
      id: string;
      content_entity_id: string;
      content_type: string | null;
      user_id: string | null;
      created_at: string;
    }
  >();

  const loadAll = async (
    mode: "indexing_running" | "indexing_pending_after_enrichment",
  ) => {
    let offset = 0;
    for (;;) {
      let query = db
        .from("content_processing_requests")
        .select("id, content_entity_id, content_type, user_id, created_at")
        .eq("overall_status", "running")
        .gte("updated_at", params.updatedSince)
        .neq("source", params.excludedSource)
        .not("source", "like", params.excludedSourcePattern)
        .not("content_entity_id", "is", null);
      if (mode === "indexing_running") {
        query = query.eq("indexing_status", "running");
      } else {
        query = query
          .eq("fetch_status", "completed")
          .in("enrichment_status", ["completed", "skipped"])
          .eq("indexing_status", "pending");
      }
      const { data, error } = await query
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      const page = data ?? [];
      for (const row of page) {
        if (typeof row.content_entity_id === "string" && !byId.has(row.id)) {
          byId.set(row.id, {
            id: row.id,
            content_entity_id: row.content_entity_id,
            content_type: row.content_type,
            user_id: row.user_id,
            created_at: row.created_at,
          });
        }
      }
      if (page.length < pageSize) break;
      offset += pageSize;
    }
  };

  await Promise.all([
    loadAll("indexing_running"),
    loadAll("indexing_pending_after_enrichment"),
  ]);

  return [...byId.values()].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
}

export async function listRunningContentIndexingEntityIds(
  db: BackendDatabaseClient,
  entityIds: string[],
): Promise<Set<string>> {
  const running = new Set<string>();
  const batchSize = 200;
  for (let index = 0; index < entityIds.length; index += batchSize) {
    const { data, error } = await db
      .from("content_processing_requests")
      .select("content_entity_id")
      .eq("overall_status", "running")
      .in("indexing_status", ["running", "pending"])
      .in("content_entity_id", entityIds.slice(index, index + batchSize));
    if (error) throw error;
    for (const row of data ?? []) {
      if (typeof row.content_entity_id === "string") {
        running.add(row.content_entity_id);
      }
    }
  }
  return running;
}
