import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";

export type MediaTranscriptionProcessingRequest = {
  id: string;
  parent_request_id: string | null;
  user_id: string | null;
  content_entity_id: string | null;
  content_type: string | null;
  original_payload: unknown;
  overall_status: string;
  enrichment_status: string;
  indexing_status: string;
  fetch_attempts: number;
  created_at: string;
};

export type UnfinishedMediaTranscriptionRequest = Pick<
  MediaTranscriptionProcessingRequest,
  "id" | "content_entity_id"
>;

const MEDIA_TRANSCRIPTION_SELECT =
  "id,parent_request_id,user_id,content_entity_id,content_type,original_payload,overall_status,enrichment_status,indexing_status,fetch_attempts,created_at";
const UNFINISHED_PAGE_SIZE = 500;

export interface MediaTranscriptionStorageInterface {
  listProcessingRequestsByIds(params: {
    source: string;
    requestIds: string[];
  }): Effect.Effect<MediaTranscriptionProcessingRequest[], unknown>;
  listUnfinishedProcessingRequests(params: {
    source: string;
    updatedSince: string;
  }): Effect.Effect<UnfinishedMediaTranscriptionRequest[], unknown>;
}

export class MediaTranscriptionStorage implements MediaTranscriptionStorageInterface {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  listProcessingRequestsByIds(params: {
    source: string;
    requestIds: string[];
  }): Effect.Effect<MediaTranscriptionProcessingRequest[], unknown> {
    return Effect.tryPromise({
      try: async () => {
        const { data, error } = await this.deps.db
          .from("content_processing_requests")
          .select(MEDIA_TRANSCRIPTION_SELECT)
          .eq("source", params.source)
          .in("id", params.requestIds);
        if (error) throw error;
        return data ?? [];
      },
      catch: (error) => error,
    });
  }

  listUnfinishedProcessingRequests(params: {
    source: string;
    updatedSince: string;
  }): Effect.Effect<UnfinishedMediaTranscriptionRequest[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const rows: UnfinishedMediaTranscriptionRequest[] = [];
      for (;;) {
        const page = yield* Effect.tryPromise({
          try: async () => {
            const { data, error } = await this.deps.db
              .from("content_processing_requests")
              .select("id,content_entity_id")
              .eq("source", params.source)
              .in("overall_status", ["queued", "running"])
              .gte("updated_at", params.updatedSince)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(rows.length, rows.length + UNFINISHED_PAGE_SIZE - 1);
            if (error) throw error;
            return data ?? [];
          },
          catch: (error) => error,
        });
        rows.push(...page);
        if (page.length < UNFINISHED_PAGE_SIZE) return rows;
      }
    });
  }
}
