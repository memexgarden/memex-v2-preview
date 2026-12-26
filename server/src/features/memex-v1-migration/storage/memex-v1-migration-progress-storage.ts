import { Effect } from "effect";
import type {
  CommonDatabase,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import type { BackendDatabaseClient } from "../../core/database/database";
import type { MigrationRun } from "../utils/migration-worker-context";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import {
  readPostgrestEffect,
  readPostgrestOrDieEffect,
} from "../../core/storage/backend-read-query";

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

type UnfinishedMigrationRun = { id: string; updated_at: string };

/** The states in which a worker may go on with a run. */
export const ACTIVE_RUN_STATUSES = ["queued", "running", "finalizing"];

export function failedRunValues(failure: { code: string; message: string }) {
  return {
    status: "failed",
    stage: "failed",
    failed_at: new Date().toISOString(),
    failure_code: failure.code,
    failure_metadata: { support_message: failure.message.slice(0, 500) },
  };
}

export class MemexV1MigrationProgressStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  markAnnotationImagesMapped(
    request: MigrationProcessingRequestProgress,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { result_payload: result } = yield* readPostgrestEffect((signal) =>
        this.deps.db
          .from("content_processing_requests")
          .select("result_payload")
          .eq("id", request.id)
          .abortSignal(signal)
          .single(),
      );
      yield* attemptWrite(async () => {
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
      });
    });
  }

  /** Whether a worker may start more items of the run. */
  isRunActive(runId: string): Effect.Effect<boolean, unknown> {
    return attempt(async () => {
      const { data, error } = await this.deps.db
        .from("user_data_migration_runs")
        .select("id")
        .eq("id", runId)
        .in("status", ACTIVE_RUN_STATUSES)
        .neq("stage", "paused")
        .maybeSingle();
      if (error) throw error;
      return data != null;
    });
  }

  seedRequests(
    requests: MigrationProcessingRequestSeed[],
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      for (let offset = 0; offset < requests.length; offset += 250) {
        yield* attempt(async () => {
          const { error } = await this.deps.db.rpc(
            "seed_migration_processing_requests",
            {
              p_requests: requests.slice(offset, offset + 250) as CommonJson,
            },
          );
          if (error) throw error;
        });
      }
    });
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

  listAttemptedItemIds(params: {
    runId: string;
    since: string;
  }): Effect.Effect<Set<string>, unknown> {
    return Effect.gen({ self: this }, function* () {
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
        const data = yield* readPostgrestEffect((signal) =>
          query.abortSignal(signal),
        );
        for (const row of data) {
          if (row.migration_item_id) itemIds.add(row.migration_item_id);
        }
        if (data.length < pageSize) return itemIds;
        afterId = data[data.length - 1].id;
      }
    });
  }

  checkpointRequests(
    runId: string,
    checkpoints: MigrationProcessingCheckpoint[],
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      for (let offset = 0; offset < checkpoints.length; offset += 250) {
        yield* attempt(async () => {
          const { error } = await this.deps.db.rpc(
            "checkpoint_migration_processing_requests",
            {
              p_run_id: runId,
              p_checkpoints: checkpoints.slice(offset, offset + 250),
            },
          );
          if (error) throw error;
        });
      }
    });
  }

  getSummary(runId: string) {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .rpc("get_migration_processing_summary", { p_run_id: runId })
        .abortSignal(signal),
    );
  }

  /** The runs that a stopped process may have left, without the paused ones. */
  listUnfinishedRuns(): Effect.Effect<UnfinishedMigrationRun[], unknown> {
    return Effect.tryPromise({
      try: async () => {
        const { data, error } = await this.deps.db
          .from("user_data_migration_runs")
          .select("id,updated_at")
          .in("status", ACTIVE_RUN_STATUSES)
          .neq("stage", "paused")
          .order("queued_at");
        if (error) throw error;
        return data;
      },
      catch: (error) => error,
    });
  }

  /** Ends a run as failed, unless something changed it since it was read. */
  failUnchangedRun(
    run: UnfinishedMigrationRun,
    failure: { code: string; message: string },
  ): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: async () => {
        const { error } = await this.deps.db
          .from("user_data_migration_runs")
          .update(failedRunValues(failure))
          .eq("id", run.id)
          .eq("updated_at", run.updated_at)
          .in("status", ACTIVE_RUN_STATUSES)
          .neq("stage", "paused");
        if (error) throw error;
      },
      catch: (error) => error,
    });
  }

  /**
   * Marks the run as running. Returns null for a run with nothing to do:
   * paused, completed or deleted. Only a request may restart a failed run.
   */
  beginRun(
    runId: string,
    options: { recovering: boolean },
  ): Effect.Effect<MigrationRun | null, unknown> {
    return Effect.tryPromise({
      try: async () => {
        const { data: current, error: readError } = await this.deps.db
          .from("user_data_migration_runs")
          .select("consecutive_failures,started_at")
          .eq("id", runId)
          .maybeSingle();
        if (readError) throw readError;
        if (!current) return null;
        const { data, error } = await this.deps.db
          .from("user_data_migration_runs")
          .update({
            status: "running",
            stage: "v1_source_read",
            started_at: current.started_at ?? new Date().toISOString(),
            failed_at: null,
            failure_code: null,
            updated_at: new Date().toISOString(),
            // Counts the starts since the last progress, so that a run that
            // takes the process down cannot restart without end.
            consecutive_failures: options.recovering
              ? current.consecutive_failures + 1
              : 0,
          })
          .eq("id", runId)
          .in(
            "status",
            options.recovering
              ? ACTIVE_RUN_STATUSES
              : [...ACTIVE_RUN_STATUSES, "failed"],
          )
          .neq("stage", "paused")
          .select(
            "id,legacy_firebase_uid,destination_user_id,consecutive_failures,status,stage",
          )
          .maybeSingle();
        if (error) throw error;
        return data;
      },
      catch: (error) => error,
    });
  }
}
