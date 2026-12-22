import type { Database } from "@app/common/storage/database.types";
import type { BackendDatabaseClient } from "../../core/database/database";

type ContentProcessingRequestRow =
  Database["public"]["Tables"]["content_processing_requests"]["Row"];

export type QueuedContentProcessingRequestRow = Pick<
  ContentProcessingRequestRow,
  "id" | "parent_request_id" | "user_id" | "original_payload"
>;

export type MediaTranscriptionRequestStorageRow = Pick<
  ContentProcessingRequestRow,
  | "id"
  | "source"
  | "original_payload"
  | "overall_status"
  | "enrichment_status"
  | "fetch_attempts"
  | "created_at"
>;

export async function listBulkImportChildStatuses(
  db: BackendDatabaseClient,
  parentRequestId: string,
  source: string,
): Promise<
  Array<Pick<ContentProcessingRequestRow, "fetch_status" | "overall_status">>
> {
  const { data, error } = await db
    .from("content_processing_requests")
    .select("fetch_status,overall_status")
    .eq("parent_request_id", parentRequestId)
    .eq("source", source);

  if (error) throw error;
  return data ?? [];
}

export async function listClaimableBulkImportItems(
  db: BackendDatabaseClient,
  params: {
    sources: string[];
    limit: number;
    parentRequestId?: string;
    staleCutoff: string;
  },
): Promise<QueuedContentProcessingRequestRow[]> {
  const buildQuery = (status: "queued" | "running", limit: number) => {
    let query = db
      .from("content_processing_requests")
      .select("id,parent_request_id,user_id,original_payload")
      .in("source", params.sources)
      .eq("overall_status", status)
      .order("created_at", { ascending: true })
      .limit(limit);

    if (status === "running") {
      query = query.or(
        `fetch_started_at.lt.${params.staleCutoff},fetch_started_at.is.null`,
      );
    }
    if (params.parentRequestId) {
      query = query.eq("parent_request_id", params.parentRequestId);
    }
    return query;
  };

  const { data: queued, error: queuedError } = await buildQuery(
    "queued",
    params.limit,
  );
  if (queuedError) throw queuedError;

  const remaining = Math.max(params.limit - (queued?.length ?? 0), 0);
  if (remaining === 0) return queued ?? [];

  const { data: stale, error: staleError } = await buildQuery(
    "running",
    remaining,
  );
  if (staleError) throw staleError;
  return [...(queued ?? []), ...(stale ?? [])];
}

export async function claimBulkImportItem(
  db: BackendDatabaseClient,
  params: {
    requestId: string;
    userId?: string;
    sources: string[];
    staleCutoff: string;
    patch: Database["public"]["Tables"]["content_processing_requests"]["Update"];
  },
): Promise<QueuedContentProcessingRequestRow | null> {
  const applyPatch = () => {
    const query = db
      .from("content_processing_requests")
      .update(params.patch)
      .eq("id", params.requestId)
      .in("source", params.sources);

    return params.userId === undefined
      ? query
      : query.eq("user_id", params.userId);
  };

  const { data: queued, error: queuedError } = await applyPatch()
    .eq("overall_status", "queued")
    .select("id,parent_request_id,user_id,original_payload")
    .maybeSingle();
  if (queuedError) throw queuedError;
  if (queued) return queued;

  const { data, error } = await applyPatch()
    .eq("overall_status", "running")
    .or(`fetch_started_at.lt.${params.staleCutoff},fetch_started_at.is.null`)
    .select("id,parent_request_id,user_id,original_payload")
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function listMediaTranscriptionRequests(
  db: BackendDatabaseClient,
  params: {
    source: string;
    contentEntityId: string;
    userId?: string;
  },
): Promise<MediaTranscriptionRequestStorageRow[]> {
  let query = db
    .from("content_processing_requests")
    .select(
      "id, source, original_payload, overall_status, enrichment_status, fetch_attempts, created_at",
    )
    .eq("source", params.source)
    .eq("content_entity_id", params.contentEntityId);

  if (params.userId) query = query.eq("user_id", params.userId);

  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function claimMediaTranscriptionRequest(
  db: BackendDatabaseClient,
  params: {
    requestId: string;
    overallStatus: string;
    patch: Database["public"]["Tables"]["content_processing_requests"]["Update"];
    fetchAttempts: number;
    expectedUpdatedAt?: string;
  },
): Promise<boolean> {
  let query = db
    .from("content_processing_requests")
    .update(params.patch)
    .eq("id", params.requestId)
    .eq("overall_status", params.overallStatus);

  if (params.expectedUpdatedAt !== undefined) {
    query = query
      .eq("updated_at", params.expectedUpdatedAt)
      .eq("fetch_attempts", params.fetchAttempts);
  }

  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
