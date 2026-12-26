import { Effect, Semaphore } from "effect";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import { Logic } from "@app/common/features/core/logic/logic";
import type { ContentProcessingRequestRow } from "../../content-processing/types";
import {
  attempt,
  DATABASE_RETRY,
  databaseStep,
} from "../../core/utils/attempt";
import { getContentProcessingOwnershipKey } from "../../core/utils/content-processing-ownership";
import {
  JOB_STOP_LIMIT,
  onStop,
  stopWithin,
} from "../../core/utils/stop-within";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  BackfillClassificationInput,
  AutoTagClassificationResult,
} from "../types";
import {
  BACKFILL_RECOVERY_WINDOW_MS,
  toRecord,
  toCommonJson,
} from "../utils/auto-tagging-storage-helpers";
import { getPayloadRuleId } from "../utils/backfill-row-mappers";
import { runAutoTaggingForContentEntity } from "../utils/run-auto-tagging";

// An item that takes the process down with it must not run at every start.
const MAX_ITEM_RUNS = 3;

export type AutoTaggingBackfillCall = {
  batchId: string;
  /** Started by the worker, not by a caller: only for work that nobody does. */
  recovery: boolean;
};

export type AutoTaggingBackfillResult = {
  completed: number;
  failed: number;
  skipped: number;
};

type ItemOutcome = keyof AutoTaggingBackfillResult;

interface AutoTaggingBackfillLogicDeps {
  functionDeps: FunctionHandlerDeps;
  /** Items in progress at one time, for all backfills together. */
  concurrency: number;
  runAutoTagging?: typeof runAutoTaggingForContentEntity;
}

export class AutoTaggingBackfillLogic extends Logic<
  AutoTaggingBackfillLogicDeps,
  Record<string, never>
> {
  private readonly itemSlots: Semaphore.Semaphore;

  constructor(deps: AutoTaggingBackfillLogicDeps) {
    super({ deps, initialState: {} });
    this.itemSlots = Semaphore.makeUnsafe(deps.concurrency);
  }

  /**
   * A backfill has no row of its own. The items in progress change last, so
   * one recent unfinished item resumes all items of its backfill.
   */
  listUnfinishedBackfills(): Effect.Effect<string[], unknown> {
    const { autoTagging } = this.deps.functionDeps.storage;
    return Effect.suspend(() =>
      autoTagging.listUnfinishedBackfills({
        updatedSince: new Date(
          Date.now() - BACKFILL_RECOVERY_WINDOW_MS,
        ).toISOString(),
      }),
    ).pipe(Effect.retry(DATABASE_RETRY));
  }

  /**
   * Each backfill waits for at most `concurrency` slots at a time. The slots
   * go out in order of arrival, so a small one does not wait for a large one.
   */
  processBackfill(
    call: AutoTaggingBackfillCall,
  ): Effect.Effect<AutoTaggingBackfillResult, unknown> {
    const { autoTagging } = this.deps.functionDeps.storage;
    return Effect.gen({ self: this }, function* () {
      const requestIds = yield* autoTagging
        .listUnfinishedBackfillRequestIds({ batchId: call.batchId })
        .pipe(Effect.retry(DATABASE_RETRY));
      const outcomes = yield* Effect.forEach(
        requestIds,
        (requestId) =>
          this.itemSlots.withPermit(this.processItem(requestId, call)),
        { concurrency: this.deps.concurrency },
      );
      const result = { completed: 0, failed: 0, skipped: 0 };
      for (const outcome of outcomes) result[outcome] += 1;
      return result;
    });
  }

  /** One item that cannot be recorded must not stop the others. */
  private processItem(
    requestId: string,
    call: AutoTaggingBackfillCall,
  ): Effect.Effect<ItemOutcome> {
    const { workOwnership, backendSentry, logger } =
      this.deps.functionDeps.services;
    const key = getContentProcessingOwnershipKey(requestId);
    const work = this.runItem(requestId, call);
    const owned: Effect.Effect<ItemOutcome, unknown> = call.recovery
      ? Effect.map(workOwnership.runIfFree(key, work), (result) =>
          result.acquired ? result.result : "skipped",
        )
      : workOwnership.hold(key, work);
    // A slow write still needs its lock after the caller stops waiting.
    return stopWithin(owned, {
      limit: JOB_STOP_LIMIT,
      onLimit: () =>
        logger.warn(
          "[auto-tagging-backfill] item still running at the stop limit",
          { requestId },
        ),
    }).pipe(
      Effect.catch((error) =>
        Effect.sync((): ItemOutcome => {
          backendSentry.captureException(error, {
            context: "auto-tagging-backfill:item",
            extras: { requestId, batchId: call.batchId },
          });
          return "failed";
        }),
      ),
    );
  }

  private runItem(
    requestId: string,
    call: AutoTaggingBackfillCall,
  ): Effect.Effect<ItemOutcome, unknown> {
    const deps = this.deps.functionDeps;
    const { contentProcessing } = deps.storage;
    return Effect.gen({ self: this }, function* () {
      const row = yield* databaseStep(() =>
        contentProcessing.loadRequest(requestId),
      );
      // Only recovery may take over an item that an earlier run started.
      const canStart =
        row?.overall_status === "queued" ||
        (call.recovery && row?.overall_status === "running");
      if (!row || !canStart) return "skipped";

      if (call.recovery && row.auto_tagging_attempts >= MAX_ITEM_RUNS) {
        return yield* this.failItem(
          row,
          `Auto-tagging stopped without finishing in ${row.auto_tagging_attempts} runs`,
        );
      }
      const ruleId = getPayloadRuleId(row.original_payload);
      const contentEntityId = row.content_entity_id;
      if (!ruleId || !contentEntityId) {
        return yield* this.failItem(row, "The auto-tagging item is incomplete");
      }

      const isStarted = yield* attempt(() =>
        contentProcessing.updateRequestIfUnchanged({
          requestId,
          updatedAt: row.updated_at,
          patch: {
            current_stage: "auto_tagging",
            overall_status: "running",
            auto_tagging_status: "running",
            auto_tagging_attempts: row.auto_tagging_attempts + 1,
            auto_tagging_error: null,
            auto_tagging_started_at: new Date().toISOString(),
            auto_tagging_finished_at: null,
            last_error_stage: null,
            last_error_message: null,
          },
        }),
      );
      if (!isStarted) return "skipped";

      const runAutoTagging =
        this.deps.runAutoTagging ?? runAutoTaggingForContentEntity;
      const result = yield* onStop(
        runAutoTagging({
          deps,
          userId: row.user_id,
          contentEntityId,
          contentType: row.content_type,
          processingRequestId: requestId,
          ruleIds: [ruleId],
          stageAlreadyRunning: true,
          classifyBackfill: (params) => this.classifyBackfill(row, params),
        }),
        () => this.giveRunBack(row),
      );
      return result.errorMessage ? "failed" : "completed";
    }).pipe(Effect.uninterruptible);
  }

  private classifyBackfill(
    row: ContentProcessingRequestRow,
    { input, rules, classify }: BackfillClassificationInput,
  ): Effect.Effect<AutoTagClassificationResult, unknown> {
    const { services, storage } = this.deps.functionDeps;
    return Effect.gen(function* () {
      const fingerprint = yield* attempt(() =>
        hashSecretToken(
          services.crypto,
          JSON.stringify([
            row.id,
            row.user_id,
            row.content_entity_id,
            rules,
            input,
          ]),
        ),
      );
      const saved = toRecord(
        toRecord(row.result_payload).autoTaggingCheckpoint,
      );
      if (
        saved.fingerprint === fingerprint &&
        Array.isArray(saved.results) &&
        saved.results.length === input.tags.length &&
        saved.results.every(
          (result, index) =>
            result?.taskId === input.tags[index].taskId &&
            result.ruleId === input.tags[index].ruleId &&
            result.shouldApply === result.confidence > 0 &&
            typeof result.reason === "string" &&
            result.reason.trim().length > 0 &&
            Number.isInteger(result.confidence) &&
            result.confidence <= 5 &&
            (input.tags[index].relevanceRubric
              ? (result.confidence === -1 &&
                  result.relevanceScore === undefined) ||
                (result.confidence > 0 &&
                  result.relevanceScore === result.confidence)
              : result.confidence >= 0),
        )
      ) {
        return saved.results;
      }

      const results = yield* classify;
      // A worker can lose its connection after the tag commits but before completion.
      const written = yield* databaseStep(() =>
        storage.contentProcessing.updateLockedRequest({
          requestId: row.id,
          resultPatch: toCommonJson({
            autoTaggingCheckpoint: { fingerprint, results },
          }),
        }),
      );
      if (!written) {
        return yield* Effect.fail(
          new Error("Auto-tagging backfill request disappeared"),
        );
      }
      return results;
    });
  }

  /** The limit on runs is for an item that ends the process, not for a stop. */
  private giveRunBack(
    row: Pick<ContentProcessingRequestRow, "id" | "auto_tagging_attempts">,
  ): Effect.Effect<void> {
    const { storage, services } = this.deps.functionDeps;
    return databaseStep(() =>
      storage.contentProcessing.updateRequest(row.id, {
        auto_tagging_attempts: row.auto_tagging_attempts,
      }),
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          services.logger.warn(
            "[auto-tagging-backfill] could not give the run back",
            { requestId: row.id, error },
          ),
        ),
      ),
    );
  }

  private failItem(
    row: Pick<ContentProcessingRequestRow, "id">,
    message: string,
  ): Effect.Effect<ItemOutcome, unknown> {
    const deps = this.deps.functionDeps;
    return attempt(() =>
      deps.contentProcessingWorkflow.markContentProcessingStageFailed({
        deps,
        requestId: row.id,
        stage: "auto_tagging",
        error: new Error(message),
      }),
    ).pipe(Effect.as("failed" as const));
  }
}
