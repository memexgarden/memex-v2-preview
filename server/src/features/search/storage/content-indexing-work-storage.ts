import type { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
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

/** The save that started the last reading of the PDF, and its unfinished saves. */
export function listPdfProcessingRequestIds(
  db: BackendDatabaseClient,
  entityId: string,
): Effect.Effect<string[], unknown> {
  return attempt(async () => {
    const [job, requests] = await Promise.all([
      db
        .from("pdf_ingestion_jobs")
        .select("requestId:options->>processing_request_id")
        .eq("content_entity_id", entityId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from("content_processing_requests")
        .select("id")
        .eq("content_entity_id", entityId)
        .eq("content_type", "pdf")
        .in("overall_status", ["queued", "running"]),
    ]);
    const error = job.error ?? requests.error;
    if (error) {
      throw error;
    }
    const jobRequestId = job.data?.requestId;
    return [
      ...new Set([
        ...(jobRequestId ? [jobRequestId] : []),
        ...(requests.data ?? []).map(({ id }) => id),
      ]),
    ];
  });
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
): Promise<string> {
  const { data, error } = await db.rpc("enqueue_named_entity_indexing_job", {
    p_entity_id: params.entityId,
    p_user_id: params.userId,
    p_indexing_generation_id: params.indexingGenerationId,
    p_max_attempts: params.maxAttempts,
  });
  if (error) {
    throw error;
  }
  return data;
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
