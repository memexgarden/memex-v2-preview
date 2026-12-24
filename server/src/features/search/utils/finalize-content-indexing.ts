import { Effect } from "effect";
import { ContentProcessingPendingError } from "../../content-processing/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { toCommonJson } from "../../core/utils/to-common-json";
import type { IndexContentResult } from "./index-content-worker";

export const INDEXING_DONE_STATUS = "indexing-done";
export const INDEXING_FINALIZATION_LEASE_MS = 10 * 60_000;

export function isObjectRecord(
  value: unknown,
): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

type FinalizationParams = {
  deps: FunctionHandlerDeps;
  entityId?: string;
  processingRequestId?: string;
  contentType?: string;
  userId?: string | null;
  result: IndexContentResult;
  forceFinalization?: boolean;
  resumeContinuation?: Effect.Effect<void, unknown>;
};

/** Returns false when the indexing of the request is already recorded. */
function claimFinalization(
  { deps, forceFinalization }: FinalizationParams,
  processingRequestId: string,
): Effect.Effect<boolean, unknown> {
  const { contentProcessing } = deps.storage;
  return Effect.gen(function* () {
    for (let tries = 0; tries < 3; tries += 1) {
      const request = yield* attempt(() =>
        contentProcessing.loadRequest(processingRequestId),
      );
      if (!request) {
        return yield* Effect.fail(
          new Error("Indexing processing request no longer exists"),
        );
      }
      if (
        request.indexing_status === "completed" ||
        request.indexing_status === "skipped"
      ) {
        return false;
      }
      if (request.indexing_status === "failed") {
        return yield* Effect.fail(
          new Error(
            request.last_error_message ?? "Indexing processing request failed",
          ),
        );
      }
      const payload = isObjectRecord(request.result_payload)
        ? request.result_payload
        : {};
      const finalization = isObjectRecord(payload.indexingFinalization)
        ? payload.indexingFinalization
        : {};
      const startedAt =
        typeof finalization.startedAt === "string"
          ? Date.parse(finalization.startedAt)
          : 0;
      if (
        !forceFinalization &&
        finalization.indexingStartedAt === request.indexing_started_at &&
        Date.now() - startedAt < INDEXING_FINALIZATION_LEASE_MS
      ) {
        break;
      }
      const claimed = yield* attempt(() =>
        contentProcessing.updateRequestIfUnchanged({
          requestId: processingRequestId,
          updatedAt: request.updated_at,
          patch: {
            result_payload: toCommonJson({
              ...payload,
              indexingFinalization: {
                startedAt: new Date().toISOString(),
                indexingStartedAt: request.indexing_started_at,
              },
            }),
          },
        }),
      );
      if (claimed) return true;
    }
    return yield* Effect.fail(
      new ContentProcessingPendingError(
        "Indexing finalization is already being coordinated",
        processingRequestId,
        "indexing",
        INDEXING_FINALIZATION_LEASE_MS,
      ),
    );
  });
}

/** Records the result of an indexing run. A stop waits for the records. */
export function finalizeContentIndexing(
  params: FinalizationParams,
): Effect.Effect<IndexContentResult, unknown> {
  const { deps, entityId, processingRequestId, contentType, result } = params;
  const { embeddingIssue } = result;
  return Effect.gen(function* () {
    if (result.success && processingRequestId) {
      const claimed = yield* claimFinalization(params, processingRequestId);
      if (!claimed) return result;
    }
    yield* params.resumeContinuation ?? Effect.void;

    const handlerRan =
      result.ftsUpdated !== undefined || result.embeddingUpdated !== undefined;
    const hasEmbeddingFailure =
      embeddingIssue?.status === "failed" ||
      embeddingIssue?.status === "partial";
    if (result.success && entityId && handlerRan && !hasEmbeddingFailure) {
      yield* attemptWrite(() =>
        deps.storage.pageInteractions.setContentEntityMetadataStatus({
          contentEntityId: entityId,
          status: INDEXING_DONE_STATUS,
        }),
      );
    }

    if (result.success && entityId && processingRequestId) {
      yield* attempt(() =>
        deps.searchRuntimeWorkflow.markContentProcessingStageCompleted({
          deps,
          requestId: processingRequestId,
          stage: "indexing",
          contentEntityId: entityId,
          contentType: contentType ?? null,
          completeOverall: false,
          resultPatch: {
            indexing: {
              success: result.success,
              message: result.message,
              ftsUpdated: result.ftsUpdated,
              embeddingUpdated: result.embeddingUpdated,
              embeddingIssue,
            },
          },
        }),
      );
    }

    return result;
  }).pipe(Effect.uninterruptible);
}
