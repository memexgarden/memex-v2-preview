import { Effect } from "effect";
import type {
  CommonDatabase,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestOrDieEffect } from "../../core/storage/backend-read-query";

type RequestTable =
  CommonDatabase["public"]["Tables"]["content_processing_requests"];
export type MigrationProcessingRequestSeed = Pick<
  RequestTable["Insert"],
  | "id"
  | "user_id"
  | "source"
  | "migration_run_id"
  | "migration_item_id"
  | "migration_item_kind"
  | "migration_completed_at"
  | "migration_error"
  | "content_entity_id"
  | "content_type"
  | "original_payload"
  | "result_payload"
  | "current_stage"
  | "overall_status"
  | "fetch_status"
  | "fetch_attempts"
  | "enrichment_status"
  | "indexing_status"
  | "auto_tagging_status"
>;

const PROGRESS_COLUMNS =
  "id,parent_request_id,source,migration_run_id,migration_item_id,migration_item_kind,migration_completed_at,migration_error,content_entity_id,content_type,result_payload,current_stage,overall_status,fetch_status,enrichment_status,indexing_status,auto_tagging_status,last_error_message,created_at" as const;

export type MigrationProcessingRequestProgress = Pick<
  RequestTable["Row"],
  | "id"
  | "parent_request_id"
  | "source"
  | "migration_run_id"
  | "migration_item_id"
  | "migration_item_kind"
  | "migration_completed_at"
  | "migration_error"
  | "content_entity_id"
  | "content_type"
  | "result_payload"
  | "current_stage"
  | "overall_status"
  | "fetch_status"
  | "enrichment_status"
  | "indexing_status"
  | "auto_tagging_status"
  | "last_error_message"
  | "created_at"
>;

export type MigrationProcessingCheckpoint = {
  id: string;
  completedAt: string | null;
  error: string | null;
  resolvedContentId?: string;
};

export class MemexV1MigrationProgressStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  async markAnnotationImagesMapped(
    request: MigrationProcessingRequestProgress,
  ): Promise<void> {
    const { data, error: readError } = await this.deps.db
      .from("content_processing_requests")
      .select("result_payload")
      .eq("id", request.id)
      .single();
    if (readError) throw readError;
    const result = data.result_payload;
    const { error } = await this.deps.db
      .from("content_processing_requests")
      .update({
        result_payload: {
          ...(result && typeof result === "object" && !Array.isArray(result)
            ? result
            : {}),
          annotationImageMappingVersion: 1,
        },
      })
      .eq("id", request.id);
    if (error) throw error;
  }

  async hasActiveLease(runId: string, workerId: string): Promise<boolean> {
    const { data, error } = await this.deps.db
      .from("user_data_migration_runs")
      .select("id")
      .eq("id", runId)
      .eq("lease_owner", workerId)
      .gt("lease_expires_at", new Date().toISOString())
      .neq("stage", "paused")
      .maybeSingle();
    if (error) throw error;
    return data != null;
  }

  async seedRequests(
    requests: MigrationProcessingRequestSeed[],
    workerId?: string,
  ): Promise<void> {
    for (let offset = 0; offset < requests.length; offset += 250) {
      const { error } = await this.deps.db.rpc(
        "seed_migration_processing_requests",
        {
          p_requests: requests.slice(offset, offset + 250) as CommonJson,
          p_worker_id: workerId,
        },
      );
      if (error) throw error;
    }
  }

  listRequests(
    runId: string,
  ): Effect.Effect<MigrationProcessingRequestProgress[]> {
    return Effect.gen({ self: this }, function* () {
      const rows: MigrationProcessingRequestProgress[] = [];
      let afterId: string | undefined;
      for (;;) {
        let query = this.deps.db
          .from("content_processing_requests")
          .select(PROGRESS_COLUMNS)
          .eq("migration_run_id", runId)
          .order("id")
          .limit(500);
        if (afterId) query = query.gt("id", afterId);
        const data = yield* readPostgrestOrDieEffect((signal) =>
          query.abortSignal(signal),
        );
        rows.push(...data);
        // The worker keeps the newest request of an item, by creation order.
        if (data.length < 500)
          return rows.sort(
            (a, b) =>
              a.created_at.localeCompare(b.created_at) ||
              a.id.localeCompare(b.id),
          );
        afterId = data[data.length - 1].id;
      }
    });
  }

  async listAttemptedItemIds(params: {
    runId: string;
    since: string;
  }): Promise<Set<string>> {
    const itemIds = new Set<string>();
    const pageSize = 1_000;
    let afterId: string | undefined;
    for (;;) {
      let query = this.deps.db
        .from("content_processing_requests")
        .select("id,migration_item_id")
        .eq("migration_run_id", params.runId)
        .gte("created_at", params.since)
        .not("migration_item_id", "is", null)
        .order("id")
        .limit(pageSize);
      if (afterId) query = query.gt("id", afterId);
      const { data, error } = await query;
      if (error) throw error;
      for (const row of data) {
        if (row.migration_item_id) itemIds.add(row.migration_item_id);
      }
      if (data.length < pageSize) return itemIds;
      afterId = data[data.length - 1].id;
    }
  }

  async checkpointRequests(
    runId: string,
    checkpoints: MigrationProcessingCheckpoint[],
    workerId?: string,
  ): Promise<void> {
    for (let offset = 0; offset < checkpoints.length; offset += 250) {
      const { error } = await this.deps.db.rpc(
        "checkpoint_migration_processing_requests",
        {
          p_run_id: runId,
          p_checkpoints: checkpoints.slice(offset, offset + 250),
          p_worker_id: workerId,
        },
      );
      if (error) throw error;
    }
  }

  async getSummary(runId: string) {
    const { data, error } = await this.deps.db.rpc(
      "get_migration_processing_summary",
      { p_run_id: runId },
    );
    if (error) throw error;
    return data;
  }

  async loadLegacyProgress(runId: string): Promise<CommonJson> {
    const { data, error } = await this.deps.db
      .from("user_data_migration_runs")
      .select("failure_metadata")
      .eq("id", runId)
      .single();
    if (error) throw error;
    return data.failure_metadata;
  }
}
