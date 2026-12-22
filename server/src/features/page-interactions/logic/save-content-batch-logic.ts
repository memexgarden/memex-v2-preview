import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  SAVE_CONTENT_BATCH_CONCURRENCY,
  SAVE_CONTENT_BULK_IMPORT_ENQUEUE_CONCURRENCY,
  SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
  SAVE_CONTENT_BULK_IMPORT_SOURCE,
  type SaveContentBatchInput,
  type SaveContentBatchOutput,
  type SaveContentBatchResult,
  type SaveContentItemInput,
  type SaveContentReceiptOutput,
} from "../utils/save-content-entity-shared";
import { assertQueuedSaveContentPayload } from "~/features/core/utils/assert-queued-save-content-payload";
import { assertReceiptModeCanRun } from "../utils/assert-receipt-mode-can-run";
import { claimQueuedSaveContentBulkImportItem } from "../utils/claim-queued-save-content-bulk-import-item";
import { getBatchSaveErrorMessage } from "../utils/get-batch-save-error-message";
import { getSaveContentProcessingRequestSource } from "../utils/get-save-content-processing-request-source";
import { mapWithConcurrency } from "../../core/utils/map-with-concurrency";
import { scheduleReceiptModeSaveTask } from "../utils/schedule-receipt-mode-save-task";
import { shouldQueueSaveContentBatch } from "../utils/should-queue-save-content-batch";
import { summarizeSaveContentBulkImportChildren } from "../utils/summarize-save-content-bulk-import-children";
import { triggerSaveContentBulkImportRunnerBestEffort } from "../utils/trigger-save-content-bulk-import-runner-best-effort";
import { withForcedRetryProcessing } from "~/features/core/utils/with-forced-retry-processing";
import type {
  SaveContentEntityWithProcessingRequestOperation,
  SaveBatchProcessingOperation,
  SaveBatchProcessingOperations,
  SaveBatchQueueRuntime,
  SaveBatchItem,
  SaveQueuedItem,
} from "./types";

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const errorCode = (error as { errorCode?: unknown }).errorCode;
  return typeof errorCode === "string" ? errorCode : undefined;
}

type SaveContentBatchLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
  services: Pick<
    FunctionHandlerDeps["services"],
    "saveContentBulkImportRunner" | "logger" | "edgeRuntime"
  >;
};

export class SaveContentBatchLogic extends Logic<
  SaveContentBatchLogicDeps,
  Record<string, never>
> {
  constructor(deps: SaveContentBatchLogicDeps) {
    super({ deps, initialState: {} });
  }

  async saveContentEntityBatch(
    payload: SaveContentBatchInput,
    runtime: SaveBatchQueueRuntime,
    saveContentEntity: SaveBatchItem,
  ): Promise<SaveContentBatchOutput> {
    if (shouldQueueSaveContentBatch(payload)) {
      return this.queueSaveContentBulkImportBatch(payload, runtime);
    }

    const results = await mapWithConcurrency({
      items: payload.items,
      concurrency: SAVE_CONTENT_BATCH_CONCURRENCY,
      mapper: async (item): Promise<SaveContentBatchResult> => {
        try {
          const result = await saveContentEntity(item);
          return {
            ok: true,
            entity: result.entity,
            isNew: result.isNew,
          };
        } catch (error) {
          const errorCode = getErrorCode(error);
          return {
            ok: false,
            error: getBatchSaveErrorMessage(error),
            ...(errorCode ? { errorCode } : {}),
          };
        }
      },
    });

    return { results };
  }

  private async queueSaveContentBulkImportBatch(
    payload: SaveContentBatchInput,
    runtime: SaveBatchQueueRuntime,
  ): Promise<SaveContentBatchOutput> {
    const parentRequest = await runtime.createRequest({
      payload,
      source: SAVE_CONTENT_BULK_IMPORT_SOURCE,
      status: "running",
      currentStage: "fetch",
      resultPayload: {
        totalItems: payload.items.length,
        queuedItems: 0,
        processedItems: 0,
        failedItems: 0,
      },
    });

    const queuedItems = await mapWithConcurrency({
      items: payload.items,
      concurrency: SAVE_CONTENT_BULK_IMPORT_ENQUEUE_CONCURRENCY,
      mapper: async (item, index) => {
        return runtime.createQueuedChild({
          parentRequestId: parentRequest.id,
          payload: item,
          source: SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
          userId: runtime.userId,
          resultPayload: {
            batchIndex: index,
          },
        });
      },
    });

    await runtime.patchResult({
      requestId: parentRequest.id,
      resultPatch: {
        queuedItems: queuedItems.length,
      },
    });
    await triggerSaveContentBulkImportRunnerBestEffort({
      deps: this.deps,
      parentRequestId: parentRequest.id,
      requestedCount: queuedItems.length,
    });

    const processingRequestIds = queuedItems.map((item) => item.id);

    return {
      results: queuedItems.map((item): SaveContentBatchResult => ({
        ok: true,
        queued: true,
        processingRequestId: item.id,
        parentProcessingRequestId: parentRequest.id,
      })),
      bulkImport: {
        parentProcessingRequestId: parentRequest.id,
        processingRequestIds,
      },
    };
  }

  async processQueuedSaveContentBulkImportItem(params: {
    failStage: SaveBatchProcessingOperations["failStage"];
    itemRequestId: string;
    claimUserId?: string;
    staleAfterMs: number;
    saveContentEntityWithProcessingRequest: SaveQueuedItem;
  }): Promise<{
    claimed: boolean;
    failed: boolean;
    parentRequestId?: string;
  }> {
    const claimedItem = await claimQueuedSaveContentBulkImportItem({
      deps: this.deps,
      itemRequestId: params.itemRequestId,
      claimUserId: params.claimUserId,
      staleAfterMs: params.staleAfterMs,
    });
    if (!claimedItem) {
      return { claimed: false, failed: false };
    }

    try {
      assertQueuedSaveContentPayload(claimedItem.original_payload);
      await params.saveContentEntityWithProcessingRequest({
        payload: withForcedRetryProcessing(claimedItem.original_payload),
        userId: claimedItem.user_id,
        processingRequestId: claimedItem.id,
      });
      return {
        claimed: true,
        failed: false,
        parentRequestId: claimedItem.parent_request_id ?? undefined,
      };
    } catch (error) {
      await params.failStage({
        requestId: claimedItem.id,
        error,
      });
      return {
        claimed: true,
        failed: true,
        parentRequestId: claimedItem.parent_request_id ?? undefined,
      };
    }
  }

  async refreshSaveContentBulkImportParent(params: {
    operations: Pick<
      SaveBatchProcessingOperations,
      "completePipeline" | "patchResult"
    >;
    parentRequestId: string;
  }): Promise<void> {
    const summary = await summarizeSaveContentBulkImportChildren({
      deps: this.deps,
      parentRequestId: params.parentRequestId,
    });
    const resultPatch = {
      totalItems: summary.total,
      processedItems: summary.processed,
      failedItems: summary.failed,
      pendingItems: summary.pending,
    };

    if (summary.total > 0 && summary.pending === 0) {
      await params.operations.completePipeline({
        requestId: params.parentRequestId,
        resultPatch,
      });
      return;
    }

    await params.operations.patchResult({
      requestId: params.parentRequestId,
      resultPatch,
    });
  }

  async saveContentEntityReceipt(
    payload: SaveContentItemInput,
    runtime: {
      createRequest: SaveBatchProcessingOperations["createRequest"];
      backgroundTaskTracker: FunctionHandlerDeps["backgroundTaskTracker"];
      save: (input: {
        payload: SaveContentItemInput;
        processingRequestId: string;
      }) => ReturnType<SaveContentEntityWithProcessingRequestOperation>;
    },
  ): Promise<SaveContentReceiptOutput> {
    assertReceiptModeCanRun(payload);

    const processingRequest = await runtime.createRequest({
      payload,
      retryFailedMatchingPayload: true,
      source: getSaveContentProcessingRequestSource(payload),
    });
    const retryPayload = processingRequest.retried
      ? withForcedRetryProcessing(payload)
      : payload;

    scheduleReceiptModeSaveTask({
      edgeRuntime: this.deps.services.edgeRuntime,
      promise: runtime.save({
        payload: retryPayload,
        processingRequestId: processingRequest.id,
      }),
      backgroundTaskTracker: runtime.backgroundTaskTracker,
      processingRequestId: processingRequest.id,
    });

    return {
      ok: true,
      processingRequestId: processingRequest.id,
    };
  }
}
