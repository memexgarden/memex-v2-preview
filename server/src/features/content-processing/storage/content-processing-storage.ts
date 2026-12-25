import { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import type {
  ContentProcessingRequestUpdate,
  ContentProcessingLockedUpdate,
  ContentProcessingRequestInsert,
  ContentProcessingPayloadIdentity,
  ContentProcessingRequestRow,
  ContentProcessingRetryCandidateRow,
  ActiveContentProcessingRequestForEntityRow,
  ContentProcessingStageAttemptsColumn,
  ContentProcessingWaitStatusRow,
  ContentProcessingIndexingWaitStatusRow,
  ContentProcessingStorageInterface,
  InterruptedContentProcessingRequestRow,
} from "./types";

const INTERRUPTED_REQUEST_PAGE_SIZE = 500;

export class ContentProcessingStorage implements ContentProcessingStorageInterface {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  async loadMigrationSourceUserId(params: {
    runId: string;
    destinationUserId: string;
  }): Promise<string | null> {
    const { data, error } = await this.deps.db
      .from("user_data_migration_runs")
      .select("legacy_firebase_uid")
      .eq("id", params.runId)
      .eq("destination_user_id", params.destinationUserId)
      .maybeSingle();
    if (error) throw error;
    return data?.legacy_firebase_uid ?? null;
  }

  async updateLockedRequest(
    params: ContentProcessingLockedUpdate,
  ): Promise<boolean> {
    const { data, error } = await this.deps.db.rpc(
      "memex_update_content_processing_request",
      {
        p_request_id: params.requestId,
        p_patch: params.patch,
        p_result_patch: params.resultPatch,
        p_ai_connection_unavailable: params.aiConnectionUnavailable,
        p_keep_failed_status: params.keepFailedStatus,
        p_reconcile: params.reconcile,
      },
    );
    if (error) throw error;
    return data;
  }

  async loadIndexingWaitStatus(
    requestId: string,
  ): Promise<ContentProcessingIndexingWaitStatusRow | null> {
    const { data, error } = await this.deps.db
      .from("content_processing_requests")
      .select(
        "id, current_stage, overall_status, fetch_status, enrichment_status, indexing_status, auto_tagging_status, indexing_started_at, last_error_message, indexing_checkpoint:result_payload->indexingCheckpoint",
      )
      .eq("id", requestId)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  async insertRequest(
    request: ContentProcessingRequestInsert,
  ): Promise<{ id: string }> {
    const { data, error } = await this.deps.db
      .from("content_processing_requests")
      .insert(request)
      .select("id")
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  async findFailedRetryCandidate(params: {
    source: string;
    userId: string | null;
    identity: ContentProcessingPayloadIdentity | null;
    originalPayloadHash: string;
  }): Promise<ContentProcessingRetryCandidateRow | null> {
    let query = this.deps.db
      .from("content_processing_requests")
      .select("id, fetch_attempts")
      .eq("source", params.source)
      .eq("overall_status", "failed")
      .eq("current_stage", "fetch")
      .eq("fetch_status", "failed")
      .eq("last_error_stage", "fetch")
      .is("parent_request_id", null)
      .order("created_at", { ascending: false })
      .limit(1);
    // Both lookups keep `original_payload_hash is not null`, the condition
    // of the partial index on failed requests, so the save hot path reads
    // only this user's failed requests.
    const identity = params.identity;
    if (identity == null) {
      query = query.eq("original_payload_hash", params.originalPayloadHash);
    } else {
      query = query
        .not("original_payload_hash", "is", null)
        .eq(`original_payload->data->>${identity.field}`, identity.value);
      query =
        identity.type == null
          ? query.is("original_payload->data->>type", null)
          : query.eq("original_payload->data->>type", identity.type);
    }

    query =
      params.userId == null
        ? query.is("user_id", null)
        : query.eq("user_id", params.userId);

    const { data, error } = await query.maybeSingle();
    if (error) {
      throw error;
    }

    return data;
  }

  async updateRequest(
    requestId: string,
    patch: ContentProcessingRequestUpdate,
  ): Promise<void> {
    const { error } = await this.deps.db
      .from("content_processing_requests")
      .update(patch)
      .eq("id", requestId);

    if (error) {
      throw error;
    }
  }

  listInterruptedRequests(params: {
    updatedSince: string;
    excludedSources: string[];
  }): Effect.Effect<InterruptedContentProcessingRequestRow[], unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const requests: InterruptedContentProcessingRequestRow[] = [];
        for (let from = 0; ; from += INTERRUPTED_REQUEST_PAGE_SIZE) {
          const { data, error } = await this.deps.db
            .from("content_processing_requests")
            .select("id, updated_at")
            .eq("overall_status", "running")
            .gte("updated_at", params.updatedSince)
            .not("source", "in", `(${params.excludedSources.join(",")})`)
            .not("source", "like", "memex-v1-%")
            // The bulk import runner fetches its own unfinished items again.
            .or(
              "source.neq.save-content-bulk-import-item,fetch_status.not.in.(pending,running)",
            )
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, from + INTERRUPTED_REQUEST_PAGE_SIZE - 1)
            .abortSignal(signal);
          if (error) throw error;
          requests.push(...data);
          if (data.length < INTERRUPTED_REQUEST_PAGE_SIZE) return requests;
        }
      },
      catch: (error) => error,
    });
  }

  async updateRequestIfUnchanged(params: {
    requestId: string;
    updatedAt: string;
    patch: ContentProcessingRequestUpdate;
  }): Promise<boolean> {
    const { data, error } = await this.deps.db
      .from("content_processing_requests")
      .update(params.patch)
      .eq("id", params.requestId)
      .eq("updated_at", params.updatedAt)
      .select("id")
      .maybeSingle();

    if (error) throw error;
    return Boolean(data);
  }

  async restartFailedFetch(params: {
    requestId: string;
    fetchAttempts: number;
    patch: ContentProcessingRequestUpdate;
  }): Promise<{ id: string } | null> {
    const { data, error } = await this.deps.db
      .from("content_processing_requests")
      .update(params.patch)
      .eq("id", params.requestId)
      .eq("overall_status", "failed")
      .eq("current_stage", "fetch")
      .eq("fetch_status", "failed")
      .eq("last_error_stage", "fetch")
      .eq("fetch_attempts", params.fetchAttempts)
      .select("id")
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async loadRequest(
    requestId: string,
  ): Promise<ContentProcessingRequestRow | null> {
    const { data, error } = await this.deps.db
      .from("content_processing_requests")
      .select("*")
      .eq("id", requestId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async findActiveRequest(params: {
    source: string;
    contentEntityId?: string | null;
    userId?: string | null;
    parentRequestId?: string | null;
  }): Promise<ContentProcessingRequestRow | null> {
    let query = this.deps.db
      .from("content_processing_requests")
      .select("*")
      .eq("source", params.source)
      .in("overall_status", ["queued", "running"])
      .order("created_at", { ascending: false })
      .limit(1);

    if (params.contentEntityId !== undefined) {
      query =
        params.contentEntityId == null
          ? query.is("content_entity_id", null)
          : query.eq("content_entity_id", params.contentEntityId);
    }
    if (params.userId !== undefined) {
      query =
        params.userId == null
          ? query.is("user_id", null)
          : query.eq("user_id", params.userId);
    }
    if (params.parentRequestId !== undefined) {
      query =
        params.parentRequestId == null
          ? query.is("parent_request_id", null)
          : query.eq("parent_request_id", params.parentRequestId);
    }

    const { data, error } = await query.maybeSingle();
    if (error) {
      throw error;
    }

    return data;
  }

  async listChildren(params: {
    parentRequestId: string;
    source?: string;
  }): Promise<ContentProcessingRequestRow[]> {
    let query = this.deps.db
      .from("content_processing_requests")
      .select("*")
      .eq("parent_request_id", params.parentRequestId)
      .order("created_at", { ascending: true });

    if (params.source) {
      query = query.eq("source", params.source);
    }

    const { data, error } = await query;
    if (error) {
      throw error;
    }

    return data ?? [];
  }

  async updateRequestAndReturn(
    requestId: string,
    patch: ContentProcessingRequestUpdate,
  ): Promise<ContentProcessingRequestRow> {
    const { data, error } = await this.deps.db
      .from("content_processing_requests")
      .update(patch)
      .eq("id", requestId)
      .select("*")
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  async findActiveRequestForContentEntity(params: {
    contentEntityId: string;
    excludeRequestId?: string;
  }): Promise<ActiveContentProcessingRequestForEntityRow | null> {
    let query = this.deps.db
      .from("content_processing_requests")
      .select("id, current_stage, overall_status, source")
      .eq("content_entity_id", params.contentEntityId)
      .in("overall_status", ["queued", "running"])
      .or(
        "enrichment_status.in.(pending,running),indexing_status.in.(pending,running)",
      )
      .order("created_at", { ascending: false })
      .limit(1);

    if (params.excludeRequestId) {
      query = query.neq("id", params.excludeRequestId);
    }

    const { data, error } = await query.maybeSingle();
    if (error) {
      throw error;
    }

    return data;
  }

  loadStageAttempts(
    requestId: string,
    column: ContentProcessingStageAttemptsColumn,
  ): Effect.Effect<number | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* attempt((signal) =>
        this.deps.db
          .from("content_processing_requests")
          .select(column)
          .eq("id", requestId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      if (error) return yield* Effect.fail(error);
      return data && (data as Record<typeof column, number>)[column];
    });
  }

  updateRequestIfAttemptsUnchanged(params: {
    requestId: string;
    column: ContentProcessingStageAttemptsColumn;
    attempts: number;
    patch: ContentProcessingRequestUpdate;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { data, error } = yield* attemptWrite(() =>
        this.deps.db
          .from("content_processing_requests")
          .update(params.patch)
          .eq("id", params.requestId)
          .eq(params.column, params.attempts)
          .select("id")
          .maybeSingle(),
      );
      if (error) return yield* Effect.fail(error);
      return Boolean(data);
    });
  }

  async loadWaitStatus(
    requestId: string,
  ): Promise<ContentProcessingWaitStatusRow | null> {
    const { data, error } = await this.deps.db
      .rpc("get_content_processing_wait_status", {
        p_request_id: requestId,
      })
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }
}
