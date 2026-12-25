import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  READ_PAGE_SIZE,
  readAllRowsEffect,
} from "../../core/storage/backend-read-query";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  ContentProcessingRequestRow,
  MediaTranscriptionRequestStorageRow,
} from "./types";

export function listBulkImportChildStatuses(
  db: BackendDatabaseClient,
  parentRequestId: string,
  source: string,
): Promise<
  Array<Pick<ContentProcessingRequestRow, "fetch_status" | "overall_status">>
> {
  return runBoundaryEffect(
    readAllRowsEffect(({ afterId, signal }) =>
      db
        .from("content_processing_requests")
        .select("id,fetch_status,overall_status")
        .eq("parent_request_id", parentRequestId)
        .eq("source", source)
        .gt("id", afterId)
        .order("id")
        .limit(READ_PAGE_SIZE)
        .abortSignal(signal),
    ),
  );
}

/** An item that a worker already took reports its own outcome. */
export function failQueuedBulkImportItems(
  db: BackendDatabaseClient,
  params: { parentRequestId: string; source: string; message: string },
): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: async () => {
      const { error } = await db
        .from("content_processing_requests")
        .update({
          overall_status: "failed",
          fetch_status: "failed",
          fetch_error: params.message,
          fetch_finished_at: new Date().toISOString(),
          last_error_stage: "fetch",
          last_error_message: params.message,
        })
        .eq("parent_request_id", params.parentRequestId)
        .eq("source", params.source)
        .eq("overall_status", "queued");
      if (error) throw error;
    },
    catch: (error) => error,
  });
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
