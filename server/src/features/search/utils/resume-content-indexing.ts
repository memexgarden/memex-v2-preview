import { Effect } from "effect";
import {
  ContentProcessingPendingError,
  type ContentProcessingRequestRow,
} from "../../content-processing/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { ContentEntityRow } from "../../core/utils/content-entity";
import { triggerAutoTagContentBestEffort } from "../../core/utils/internal-function-invocation";
import { indexContentEffect } from "../handlers/index-content";
import { fetchIndexingRow } from "../indexing/shared/target";
import {
  finalizeContentIndexing,
  INDEXING_DONE_STATUS,
  INDEXING_FINALIZATION_LEASE_MS,
  isObjectRecord,
} from "./finalize-content-indexing";
import type { IndexContentResult } from "./index-content-worker";

function finishOtherStages(params: {
  deps: FunctionHandlerDeps;
  processingRequestId: string;
  indexedRow: ContentEntityRow;
  userId: string | null;
}): Effect.Effect<void, unknown> {
  const { deps, processingRequestId, indexedRow, userId } = params;
  const loadRequest = attempt(() =>
    deps.storage.contentProcessing.loadRequest(processingRequestId),
  );
  return Effect.gen(function* () {
    let request = yield* loadRequest;
    if (
      request?.enrichment_status === "running" &&
      ["enrichment-done", INDEXING_DONE_STATUS].includes(
        String(indexedRow.lifecycle_status),
      )
    ) {
      yield* attempt(() =>
        deps.searchRuntimeWorkflow.markContentProcessingStageCompleted({
          deps,
          requestId: processingRequestId,
          stage: "enrichment",
          preserveCurrentStage: true,
          resultPatch: {
            enrichment: { success: true, resumed: true },
          },
        }),
      );
      request = yield* loadRequest;
    }
    if (request?.auto_tagging_status === "pending") {
      if (indexedRow.type === "selector") {
        yield* attempt(() =>
          deps.searchRuntimeWorkflow.markContentProcessingStageSkipped({
            deps,
            requestId: processingRequestId,
            stage: "auto_tagging",
          }),
        );
      } else {
        yield* attempt(() =>
          triggerAutoTagContentBestEffort(
            deps,
            {
              content_entity_id: indexedRow.id,
              content_type: indexedRow.type,
              user_id: userId ?? undefined,
              processing_request_id: processingRequestId,
            },
            "index-content:resume-auto-tag-content",
          ),
        );
        const resumed = yield* loadRequest;
        if (
          !resumed ||
          !["completed", "skipped", "failed"].includes(
            resumed.auto_tagging_status,
          )
        ) {
          return yield* Effect.fail(
            new ContentProcessingPendingError(
              "Auto-tagging continuation has not finished",
              processingRequestId,
              "indexing",
              INDEXING_FINALIZATION_LEASE_MS,
            ),
          );
        }
      }
    }
    yield* attempt(() =>
      deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
        { entityId: indexedRow.id },
      ),
    );
  });
}

/** The result of the last run, if it ended before it could be recorded. */
function getStoredResult(
  request: ContentProcessingRequestRow,
): IndexContentResult | null {
  if (request.indexing_status !== "running") return null;
  const checkpoint = isObjectRecord(request.result_payload)
    ? request.result_payload.indexingCheckpoint
    : null;
  if (
    !isObjectRecord(checkpoint) ||
    // An earlier run indexed an older version of the content.
    checkpoint.indexingStartedAt !== request.indexing_started_at
  ) {
    return null;
  }
  const { result } = checkpoint;
  return isObjectRecord(result) &&
    result.success === true &&
    typeof result.embeddingUpdated === "boolean"
    ? (result as IndexContentResult)
    : null;
}

/**
 * Continues the indexing of a request whose process stopped. Without a stored
 * result the content is indexed again: complete chunks can belong to an older
 * version of the content. Chunks that kept their embedding cost nothing.
 */
export function resumeContentIndexingEffect({
  deps,
  processingRequestId,
}: {
  deps: FunctionHandlerDeps;
  processingRequestId: string;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const request = yield* attempt(() =>
      deps.storage.contentProcessing.loadRequest(processingRequestId),
    );
    const contentEntityId = request?.content_entity_id;
    if (
      !request ||
      request.overall_status !== "running" ||
      !contentEntityId ||
      !(
        request.indexing_status === "running" ||
        (request.indexing_status === "pending" &&
          request.fetch_status === "completed" &&
          ["completed", "skipped", "failed"].includes(
            request.enrichment_status,
          ))
      )
    ) {
      return false;
    }

    const indexedRow = yield* attempt(() =>
      fetchIndexingRow(deps, contentEntityId),
    );
    if (!indexedRow) return false;

    const otherStages = finishOtherStages({
      deps,
      processingRequestId,
      indexedRow,
      userId: request.user_id,
    });
    const storedResult = getStoredResult(request);
    const chunks = yield* attempt(() =>
      deps.storage.search.getContentEmbeddingQueueSummary({
        entityId: indexedRow.id,
      }),
    );
    const isStoredResultCurrent =
      chunks.active === 0 && chunks.failed === 0 && chunks.cancelled === 0;

    if (storedResult && isStoredResultCurrent) {
      yield* finalizeContentIndexing({
        deps,
        entityId: indexedRow.id,
        processingRequestId,
        contentType: indexedRow.type,
        userId: request.user_id,
        result: {
          ...storedResult,
          message: "Resumed persisted indexing completion",
        },
        forceFinalization: true,
        resumeContinuation: otherStages,
      });
    } else {
      yield* indexContentEffect(
        {
          content_entity_id: indexedRow.id,
          type: request.content_type ?? indexedRow.type,
          user_id: request.user_id ?? undefined,
          processing_request_id: processingRequestId,
          force: true,
        },
        deps,
      );
      yield* otherStages;
    }
    deps.services.logger.warn("[index-content] resumed unfinished indexing", {
      processingRequestId,
      entityId: indexedRow.id,
      fromStoredResult: Boolean(storedResult && isStoredResultCurrent),
    });
    return true;
  });
}

/** For the Promise contract of the migration worker. */
export function resumeContentIndexing(
  params: Parameters<typeof resumeContentIndexingEffect>[0],
): Promise<boolean> {
  return runBoundaryEffect(resumeContentIndexingEffect(params));
}
