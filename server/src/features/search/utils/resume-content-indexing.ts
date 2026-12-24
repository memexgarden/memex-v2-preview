import { ContentProcessingPendingError } from "../../content-processing/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { ContentEntityRow } from "../../core/utils/content-entity";
import { triggerAutoTagContentBestEffort } from "../../core/utils/internal-function-invocation";
import { indexContent } from "../handlers/index-content";
import { fetchIndexingRow } from "../indexing/shared/target";
import {
  finalizeContentIndexing,
  INDEXING_DONE_STATUS,
  INDEXING_FINALIZATION_LEASE_MS,
  isObjectRecord,
} from "./finalize-content-indexing";
import type { IndexContentResult } from "./index-content-worker";

const RESUME_INDEXING_STALENESS_MS = 6 * 60 * 1000;

async function runResumeContinuation(params: {
  deps: FunctionHandlerDeps;
  processingRequestId: string;
  indexedRow: ContentEntityRow;
  userId: string | null;
}): Promise<void> {
  const { deps, processingRequestId, indexedRow, userId } = params;
  let continuation =
    await deps.storage.contentProcessing.loadRequest(processingRequestId);
  if (
    continuation?.enrichment_status === "running" &&
    ["enrichment-done", INDEXING_DONE_STATUS].includes(
      String(indexedRow.lifecycle_status),
    )
  ) {
    await deps.searchRuntimeWorkflow.markContentProcessingStageCompleted({
      deps,
      requestId: processingRequestId,
      stage: "enrichment",
      preserveCurrentStage: true,
      resultPatch: {
        enrichment: { success: true, resumed: true },
      },
    });
    continuation =
      await deps.storage.contentProcessing.loadRequest(processingRequestId);
  }
  if (continuation?.auto_tagging_status === "pending") {
    if (indexedRow.type === "selector") {
      await deps.searchRuntimeWorkflow.markContentProcessingStageSkipped({
        deps,
        requestId: processingRequestId,
        stage: "auto_tagging",
      });
    } else {
      await triggerAutoTagContentBestEffort(
        deps,
        {
          content_entity_id: indexedRow.id,
          content_type: indexedRow.type,
          user_id: userId ?? undefined,
          processing_request_id: processingRequestId,
        },
        "index-content:resume-auto-tag-content",
      );
      const resumed =
        await deps.storage.contentProcessing.loadRequest(processingRequestId);
      if (
        !resumed ||
        !["completed", "skipped", "failed"].includes(
          resumed.auto_tagging_status,
        )
      )
        throw new ContentProcessingPendingError(
          "Auto-tagging continuation has not finished",
          processingRequestId,
          "indexing",
          INDEXING_FINALIZATION_LEASE_MS,
        );
    }
  }
  await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
    { entityId: indexedRow.id },
  );
}

export async function resumeContentIndexing(params: {
  deps: FunctionHandlerDeps;
  processingRequestId: string;
  ignoreStaleness?: boolean;
  rerunIncomplete?: boolean;
}): Promise<boolean> {
  const { deps, processingRequestId } = params;
  const request =
    await deps.storage.contentProcessing.loadRequest(processingRequestId);
  if (
    !request ||
    request.overall_status !== "running" ||
    !request.content_entity_id
  ) {
    return false;
  }

  const isIndexingPendingReady =
    params.rerunIncomplete === true &&
    request.fetch_status === "completed" &&
    ["completed", "skipped", "failed"].includes(request.enrichment_status) &&
    request.indexing_status === "pending";

  if (request.indexing_status !== "running" && !isIndexingPendingReady) {
    return false;
  }

  if (
    !params.ignoreStaleness &&
    Date.now() - Date.parse(request.updated_at) < RESUME_INDEXING_STALENESS_MS
  ) {
    return false;
  }

  const indexedRow = await fetchIndexingRow(deps, request.content_entity_id);
  if (!indexedRow) return false;

  const payload = isObjectRecord(request.result_payload)
    ? request.result_payload
    : {};
  const checkpoint = isObjectRecord(payload.indexingCheckpoint)
    ? payload.indexingCheckpoint
    : null;
  const chunkSummary =
    await deps.storage.search.getContentEmbeddingQueueSummary({
      entityId: indexedRow.id,
    });

  const hasValidCheckpoint =
    request.indexing_status === "running" &&
    checkpoint != null &&
    isObjectRecord(checkpoint.result) &&
    checkpoint.result.success === true &&
    typeof checkpoint.result.embeddingUpdated === "boolean" &&
    chunkSummary.active === 0 &&
    chunkSummary.failed === 0 &&
    chunkSummary.cancelled === 0;

  const canAdoptCompletedChunks =
    request.indexing_status === "running" &&
    checkpoint == null &&
    chunkSummary.active === 0 &&
    chunkSummary.total > 0 &&
    chunkSummary.failed === 0 &&
    chunkSummary.cancelled === 0 &&
    ["enrichment-done", INDEXING_DONE_STATUS].includes(
      String(indexedRow.lifecycle_status),
    );

  if (!hasValidCheckpoint && !canAdoptCompletedChunks) {
    if (!params.rerunIncomplete) {
      return false;
    }

    await indexContent(
      {
        content_entity_id: indexedRow.id,
        type: request.content_type ?? indexedRow.type,
        user_id: request.user_id ?? undefined,
        processing_request_id: processingRequestId,
        force: true,
      },
      deps,
    );
    await runResumeContinuation({
      deps,
      processingRequestId,
      indexedRow,
      userId: request.user_id,
    });
    deps.services.logger.warn("[index-content] re-ran unfinished indexing", {
      processingRequestId,
      entityId: indexedRow.id,
    });
    return true;
  }

  const result: IndexContentResult = hasValidCheckpoint
    ? {
        ...(checkpoint.result as IndexContentResult),
        message: "Resumed persisted indexing completion",
      }
    : {
        success: true,
        ftsUpdated: false,
        embeddingUpdated: true,
        message: "Recovered completed chunk indexing",
      };

  await finalizeContentIndexing({
    deps,
    entityId: indexedRow.id,
    processingRequestId,
    contentType: indexedRow.type,
    userId: request.user_id,
    result,
    forceFinalization: params.ignoreStaleness,
    resumeContinuation: () =>
      runResumeContinuation({
        deps,
        processingRequestId,
        indexedRow,
        userId: request.user_id,
      }),
  });
  deps.services.logger.warn("[index-content] resumed indexing completion", {
    processingRequestId,
    entityId: indexedRow.id,
  });
  return true;
}
