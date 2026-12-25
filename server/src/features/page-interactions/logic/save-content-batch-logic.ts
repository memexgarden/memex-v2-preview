import { Effect } from "effect";
import { attempt, attemptSync, attemptWrite } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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
import { assertReceiptModeCanRun } from "../utils/assert-receipt-mode-can-run";
import {
  runSaveContentBulkImportItem,
  type SaveContentBulkImportItemResult,
  type SaveContentBulkImportItemRun,
} from "../utils/run-save-content-bulk-import-item";
import { getBatchSaveErrorMessage } from "../utils/get-batch-save-error-message";
import { getSaveContentProcessingRequestSource } from "../utils/get-save-content-processing-request-source";
import { mapMutationsWithConcurrencyEffect } from "../../core/utils/map-with-concurrency";
import { requireSaveTurns } from "../utils/run-in-save-turn";
import { scheduleReceiptModeSaveTask } from "../utils/schedule-receipt-mode-save-task";
import { shouldQueueSaveContentBatch } from "../utils/should-queue-save-content-batch";
import { summarizeSaveContentBulkImportChildren } from "../utils/summarize-save-content-bulk-import-children";
import {
  failSaveContentBulkImport,
  triggerSaveContentBulkImportRunner,
} from "../utils/trigger-save-content-bulk-import-runner";
import { withForcedRetryProcessing } from "~/features/core/utils/with-forced-retry-processing";
import type {
  SaveContentEntityWithProcessingRequestOperation,
  SaveBatchProcessingOperation,
  SaveBatchProcessingOperations,
  SaveBatchQueueRuntime,
  SaveBatchItem,
} from "./types";

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const errorCode = (error as { errorCode?: unknown }).errorCode;
  return typeof errorCode === "string" ? errorCode : undefined;
}

type SaveContentBatchLogicDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "contentProcessing" | "pageInteractions"
  >;
  services: Pick<
    FunctionHandlerDeps["services"],
    | "backendSentry"
    | "edgeRuntime"
    | "saveContentBulkImportRunner"
    | "workOwnership"
  >;
};

export class SaveContentBatchLogic extends Logic<
  SaveContentBatchLogicDeps,
  Record<string, never>
> {
  constructor(deps: SaveContentBatchLogicDeps) {
    super({ deps, initialState: {} });
  }

  saveContentEntityBatch(
    payload: SaveContentBatchInput,
    runtime: SaveBatchQueueRuntime,
    saveContentEntity: SaveBatchItem,
  ): Effect.Effect<SaveContentBatchOutput, unknown> {
    if (shouldQueueSaveContentBatch(payload)) {
      return this.queueSaveContentBulkImportBatch(payload, runtime);
    }

    return mapMutationsWithConcurrencyEffect({
      items: payload.items,
      concurrency: SAVE_CONTENT_BATCH_CONCURRENCY,
      mapper: (item) =>
        attemptWrite(async () => saveContentEntity(item)).pipe(
          Effect.match({
            onSuccess: (result): SaveContentBatchResult => ({
              ok: true,
              entity: result.entity,
              isNew: result.isNew,
            }),
            onFailure: (error): SaveContentBatchResult => {
              const errorCode = getErrorCode(error);
              return {
                ok: false,
                error: getBatchSaveErrorMessage(error),
                ...(errorCode ? { errorCode } : {}),
              };
            },
          }),
        ),
    }).pipe(Effect.map((results) => ({ results })));
  }

  /** An import that has a request reaches the workers or ends as failed. */
  private queueSaveContentBulkImportBatch(
    payload: SaveContentBatchInput,
    runtime: SaveBatchQueueRuntime,
  ): Effect.Effect<SaveContentBatchOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const parentRequest = yield* attempt(() =>
        runtime.createRequest({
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
        }),
      );
      const importRun = {
        deps: this.deps,
        parentRequestId: parentRequest.id,
        failStage: runtime.failStage,
      };

      const queuedItems = yield* this.queueBulkImportItems({
        items: payload.items,
        parentRequestId: parentRequest.id,
        runtime,
      }).pipe(
        Effect.tapError((error) =>
          failSaveContentBulkImport({ ...importRun, error }).pipe(
            // The caller gets the first error.
            Effect.catch((failure) =>
              Effect.sync(() => {
                this.deps.services.backendSentry.captureException(failure, {
                  context: "save-content-bulk-import:record-failure",
                  extras: { parentRequestId: parentRequest.id },
                });
              }),
            ),
          ),
        ),
      );
      yield* triggerSaveContentBulkImportRunner(importRun);

      return {
        results: queuedItems.map((item): SaveContentBatchResult => ({
          ok: true,
          queued: true,
          processingRequestId: item.id,
          parentProcessingRequestId: parentRequest.id,
        })),
        bulkImport: {
          parentProcessingRequestId: parentRequest.id,
          processingRequestIds: queuedItems.map((item) => item.id),
        },
      };
    }).pipe(Effect.uninterruptible);
  }

  private queueBulkImportItems(params: {
    items: SaveContentBatchInput["items"];
    parentRequestId: string;
    runtime: SaveBatchQueueRuntime;
  }): Effect.Effect<{ id: string }[], unknown> {
    const { items, parentRequestId, runtime } = params;
    return mapMutationsWithConcurrencyEffect({
      items,
      concurrency: SAVE_CONTENT_BULK_IMPORT_ENQUEUE_CONCURRENCY,
      mapper: (item, index) =>
        attempt(() =>
          runtime.createQueuedChild({
            parentRequestId,
            payload: item,
            source: SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
            userId: runtime.userId,
            resultPayload: {
              batchIndex: index,
            },
          }),
        ),
    }).pipe(
      Effect.tap((queuedItems) =>
        attempt(() =>
          runtime.patchResult({
            requestId: parentRequestId,
            resultPatch: { queuedItems: queuedItems.length },
          }),
        ),
      ),
    );
  }

  processQueuedSaveContentBulkImportItem(
    params: SaveContentBulkImportItemRun,
  ): Effect.Effect<SaveContentBulkImportItemResult, unknown> {
    return runSaveContentBulkImportItem(this.deps, params);
  }

  refreshSaveContentBulkImportParent(params: {
    operations: Pick<
      SaveBatchProcessingOperations,
      "completePipeline" | "patchResult"
    >;
    parentRequestId: string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const summary = yield* summarizeSaveContentBulkImportChildren({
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
        yield* attemptWrite(() =>
          params.operations.completePipeline({
            requestId: params.parentRequestId,
            resultPatch,
          }),
        );
        return;
      }

      yield* attemptWrite(() =>
        params.operations.patchResult({
          requestId: params.parentRequestId,
          resultPatch,
        }),
      );
    });
  }

  saveContentEntityReceipt(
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
    const { services } = this.deps;
    return runBoundaryEffect(
      Effect.gen(function* () {
        yield* attemptSync(() => assertReceiptModeCanRun(payload));
        yield* requireSaveTurns(payload, services);

        const processingRequest = yield* attemptWrite(() =>
          runtime.createRequest({
            payload,
            retryFailedMatchingPayload: true,
            source: getSaveContentProcessingRequestSource(payload),
          }),
        );
        const retryPayload = processingRequest.retried
          ? withForcedRetryProcessing(payload)
          : payload;

        scheduleReceiptModeSaveTask({
          edgeRuntime: services.edgeRuntime,
          promise: runtime.save({
            payload: retryPayload,
            processingRequestId: processingRequest.id,
          }),
          backgroundTaskTracker: runtime.backgroundTaskTracker,
          processingRequestId: processingRequest.id,
        });

        return { ok: true as const, processingRequestId: processingRequest.id };
      }).pipe(Effect.uninterruptible),
    );
  }
}
