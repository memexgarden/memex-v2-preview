import { Effect, Schedule, Semaphore } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { attempt, DATABASE_RETRY } from "../../core/utils/attempt";
import { getContentProcessingOwnershipKey } from "../../core/utils/content-processing-ownership";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { JOB_STOP_LIMIT, stopWithin } from "../../core/utils/stop-within";
import {
  SaveFunctionUnavailableError,
  type SaveContentBulkImportItemOutcome,
  type SaveContentBulkImportWorkerServiceInterface,
} from "../services/types";
import type { SaveContentBulkImportStorageInterface } from "../storage/save-content-bulk-import-storage";

const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;
// Covers a restart of the save service.
const SAVE_RETRY = { times: 4, schedule: Schedule.exponential("1 second") };

export type SaveContentBulkImportCall = {
  parentRequestId: string;
  /** Started by the worker, not by a caller: only for work that nobody does. */
  recovery: boolean;
};

export type SaveContentBulkImportResult = {
  completed: number;
  failed: number;
  skipped: number;
};

type SaveContentBulkImportWorkerLogicDeps = {
  storage: SaveContentBulkImportStorageInterface;
  service: SaveContentBulkImportWorkerServiceInterface;
  functionDeps: FunctionHandlerDeps;
  /** Items in progress at one time, for all imports together. */
  concurrency: number;
};

export class SaveContentBulkImportWorkerLogic extends Logic<
  SaveContentBulkImportWorkerLogicDeps,
  Record<string, never>
> {
  private readonly itemSlots: Semaphore.Semaphore;

  constructor(deps: SaveContentBulkImportWorkerLogicDeps) {
    super({ deps, initialState: {} });
    this.itemSlots = Semaphore.makeUnsafe(deps.concurrency);
  }

  /**
   * An import counts as recent by its unfinished items, not by itself: the
   * items in progress change last, and one recent item resumes all of them.
   */
  listUnfinishedImports(): Effect.Effect<string[], unknown> {
    return Effect.suspend(() =>
      this.deps.storage.listUnfinishedImports(
        new Date(Date.now() - RECOVERY_WINDOW_MS).toISOString(),
      ),
    ).pipe(Effect.retry(DATABASE_RETRY));
  }

  /**
   * Each import waits for at most `concurrency` slots at a time. The slots go
   * out in order of arrival, so a small import does not wait for a large one.
   */
  processImport(
    call: SaveContentBulkImportCall,
  ): Effect.Effect<SaveContentBulkImportResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const itemIds = yield* this.deps.storage
        .listUnfinishedItems(call.parentRequestId)
        .pipe(Effect.retry(DATABASE_RETRY));
      const outcomes = yield* Effect.forEach(
        itemIds,
        (itemId) => this.itemSlots.withPermit(this.processItem(itemId, call)),
        { concurrency: this.deps.concurrency },
      );
      const failed = outcomes.filter((outcome) => outcome.failed).length;
      const started = outcomes.filter((outcome) => outcome.started).length;
      return {
        completed: started - failed,
        failed,
        skipped: outcomes.length - started,
      };
    }).pipe((work) =>
      stopWithin(work, {
        limit: JOB_STOP_LIMIT,
        onLimit: () =>
          this.deps.functionDeps.services.logger.warn(
            "[save-content-bulk-import] stopped before a failure was stored",
            { parentRequestId: call.parentRequestId },
          ),
      }),
    );
  }

  private processItem(
    itemRequestId: string,
    call: SaveContentBulkImportCall,
  ): Effect.Effect<SaveContentBulkImportItemOutcome> {
    let resume = call.recovery;
    return Effect.suspend(() => {
      const save = this.deps.service.saveItem({ itemRequestId, resume });
      // A lost answer does not tell whether the save goes on.
      resume = true;
      return save;
    }).pipe(
      Effect.retry({
        ...SAVE_RETRY,
        while: (error) => error instanceof SaveFunctionUnavailableError,
      }),
      Effect.catch((error) => this.failItem(itemRequestId, call, error)),
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.functionDeps.services.backendSentry.captureException(
            error,
            {
              context: "save-content-bulk-import:record-failure",
              extras: { itemRequestId, parentRequestId: call.parentRequestId },
            },
          );
          return { started: true, failed: true };
        }),
      ),
    );
  }

  /** An item that the save service still works on reports its own outcome. */
  private failItem(
    itemRequestId: string,
    call: SaveContentBulkImportCall,
    error: unknown,
  ): Effect.Effect<SaveContentBulkImportItemOutcome, unknown> {
    const { functionDeps: deps } = this.deps;
    const workflow = deps.pageInteractionsRuntimeWorkflow;
    const { contentProcessing } = workflow;
    return deps.services.workOwnership
      .runIfFree(
        getContentProcessingOwnershipKey(itemRequestId),
        Effect.gen(function* () {
          const request = yield* attempt(() =>
            contentProcessing.loadContentProcessingRequest({
              deps,
              requestId: itemRequestId,
            }),
          );
          if (
            request?.fetch_status !== "pending" &&
            request?.fetch_status !== "running"
          ) {
            return { started: false, failed: false };
          }
          // The next start takes up only imports with an unfinished item, so a
          // stop must not come between the last item and its import.
          yield* attempt(() =>
            contentProcessing.failCurrentContentProcessingStage({
              deps,
              requestId: itemRequestId,
              error,
            }),
          ).pipe(
            Effect.andThen(
              attempt(() =>
                workflow.refreshSaveContentBulkImportParent({
                  deps,
                  parentRequestId: call.parentRequestId,
                }),
              ),
            ),
            Effect.uninterruptible,
          );
          return { started: true, failed: true };
        }),
      )
      .pipe(
        Effect.map((owned) =>
          owned.acquired ? owned.result : { started: false, failed: false },
        ),
      );
  }
}
