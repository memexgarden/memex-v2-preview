import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  ContentProcessingPendingError,
  type ContentProcessingStage,
} from "../types";
import type { ContentProcessingRequestRow } from "../storage/types";

type ContentProcessingStageStatus =
  "pending" | "running" | "completed" | "failed" | "skipped";

const DEFAULT_STAGE_WAIT_TIMEOUT_MS = 6 * 60 * 1000;

const DEFAULT_STAGE_WAIT_POLL_INTERVAL_MS = 250;

function getStageStatus(
  row: Pick<
    ContentProcessingRequestRow,
    | "fetch_status"
    | "enrichment_status"
    | "indexing_status"
    | "auto_tagging_status"
  >,
  stage: ContentProcessingStage,
): ContentProcessingStageStatus {
  if (stage === "fetch") {
    return row.fetch_status as ContentProcessingStageStatus;
  }
  if (stage === "enrichment") {
    return row.enrichment_status as ContentProcessingStageStatus;
  }
  if (stage === "indexing") {
    return row.indexing_status as ContentProcessingStageStatus;
  }
  return row.auto_tagging_status as ContentProcessingStageStatus;
}

type StageWaitParams = {
  deps: FunctionHandlerDeps;
  requestId?: string;
  stage: ContentProcessingStage;
  timeoutMs?: number;
  pollIntervalMs?: number;
  stopWhenCanonicalChunksReady?: boolean;
};

const waitForStageEffect = (
  params: StageWaitParams,
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    const { requestId } = params;
    if (!requestId) {
      return;
    }

    const { contentProcessing } = params.deps.storage;
    const timeoutMs = params.timeoutMs ?? DEFAULT_STAGE_WAIT_TIMEOUT_MS;
    const pollIntervalMs =
      params.pollIntervalMs ?? DEFAULT_STAGE_WAIT_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeoutMs;
    const waitForCanonicalChunks =
      params.stage === "indexing" &&
      params.stopWhenCanonicalChunksReady === true;

    while (true) {
      const data = yield* Effect.tryPromise({
        try: async () =>
          waitForCanonicalChunks
            ? contentProcessing.loadIndexingWaitStatus(requestId)
            : contentProcessing.loadWaitStatus(requestId),
        catch: (error) => error,
      });
      if (!data) {
        return yield* Effect.fail(
          new Error(`Content processing request ${requestId} was not found`),
        );
      }

      const status = getStageStatus(
        data as Pick<
          ContentProcessingRequestRow,
          | "fetch_status"
          | "enrichment_status"
          | "indexing_status"
          | "auto_tagging_status"
        >,
        params.stage,
      );

      if (status === "completed" || status === "skipped") {
        return;
      }

      if ("indexing_checkpoint" in data) {
        const checkpoint = data.indexing_checkpoint as {
          indexingStartedAt?: unknown;
          result?: { success?: unknown };
        } | null;
        if (
          status === "running" &&
          data.indexing_started_at != null &&
          checkpoint?.indexingStartedAt === data.indexing_started_at &&
          checkpoint?.result?.success === true
        ) {
          return;
        }
      }

      if (status === "failed" || data.overall_status === "failed") {
        return yield* Effect.fail(
          new Error(
            data.last_error_message ??
              `Content processing ${params.stage} stage failed`,
          ),
        );
      }

      if (Date.now() >= deadline) {
        return yield* Effect.fail(
          new ContentProcessingPendingError(
            `Content processing ${params.stage} stage is still pending`,
            requestId,
            data.current_stage,
            pollIntervalMs,
          ),
        );
      }

      yield* Effect.sleep(pollIntervalMs);
    }
  });

/**
 * A disposable read passes its request signal, so that the wait ends with the
 * reader. Accepted work passes no signal and waits to the end.
 */
export function waitForContentProcessingStage({
  signal,
  ...params
}: StageWaitParams & { signal?: AbortSignal }): Promise<void> {
  return runBoundaryEffect(waitForStageEffect(params), { signal });
}
