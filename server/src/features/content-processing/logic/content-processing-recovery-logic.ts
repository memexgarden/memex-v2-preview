import { Effect, Schedule } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/logic/types";
import type {
  ContentProcessingRequestRow,
  InterruptedContentProcessingRequestRow,
} from "../storage/types";
import {
  ContentProcessingPendingError,
  type ContentProcessingRecoveryLogicInterface,
  type ContentProcessingRecoveryResult,
  type ContentProcessingStage,
} from "../types";
import { OLD_ITEM_LIMIT } from "../../core/utils/end-old-items";
import { endOldContentProcessingRequests } from "../utils/end-old-requests";
import { getContentProcessingOwnershipKey } from "../../core/utils/content-processing-ownership";

const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;
// Counts the first run too, so work that crashes the process cannot loop.
const MAX_STAGE_ATTEMPTS = 3;
// A save marks its request as live just after it created the row. A younger
// row can belong to a save that another process is only starting.
const SETTLE_MS = 10_000;
const STAGES: ContentProcessingStage[] = [
  "fetch",
  "enrichment",
  "indexing",
  "auto_tagging",
];
const DATABASE_RETRY = {
  times: 3,
  schedule: Schedule.exponential("500 millis"),
};

type RequestOutcome = "resumed" | "skipped" | "failed";

export interface ContentProcessingRecoveryDeps extends BackendLogicProps<
  "contentProcessing" | "search",
  "backendSentry" | "logger" | "workOwnership"
> {
  concurrency: number;
  sources: {
    /** Work that another recovery continues. */
    excluded: string[];
    /** Items whose fetch the bulk import runner starts again. */
    bulkImportItem: string;
  };
  areEmbeddingsDisabled: () => boolean;
  /** Does the work of one open stage, including the work that it starts. */
  resumeStage: (
    request: ContentProcessingRequestRow,
    stage: ContentProcessingStage,
  ) => Effect.Effect<void, unknown>;
  failStage: (
    request: ContentProcessingRequestRow,
    stage: ContentProcessingStage,
    error: unknown,
  ) => Effect.Effect<void, unknown>;
  /** A PDF save waits for its PDF, which has its own recovery. */
  isWaitingForPdf: (
    request: ContentProcessingRequestRow,
  ) => Effect.Effect<boolean, unknown>;
  /** The content is stored and searchable, and only its tagging is open. */
  isSavedWithoutTags: (
    request: ContentProcessingRequestRow,
  ) => Effect.Effect<boolean, unknown>;
  /** The user saved the item again, so the old save must not show as failed. */
  isReplaced: (
    request: ContentProcessingRequestRow,
  ) => Effect.Effect<boolean, unknown>;
  /** Shows a save that ended as failed to its user. */
  recordFailure: (
    request: ContentProcessingRequestRow,
    error: unknown,
  ) => Effect.Effect<void, unknown>;
  embedPendingEntity: (entity: {
    entityId: string;
    userId: string | null;
  }) => Effect.Effect<unknown, unknown>;
}

function attempt<T>(work: () => Promise<T>): Effect.Effect<T, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

function getOpenStage(
  request: ContentProcessingRequestRow,
): ContentProcessingStage | null {
  if (request.overall_status !== "running") return null;
  return (
    STAGES.find((stage) =>
      ["pending", "running"].includes(request[`${stage}_status`]),
    ) ?? null
  );
}

function createStoppedError(attempts: number): Error {
  return new Error(
    `Saving stopped ${attempts} times before it finished. Save the item again to retry.`,
  );
}

/** Continues saves that a stopped process left unfinished, and ends old ones. */
export class ContentProcessingRecoveryLogic
  extends Logic<ContentProcessingRecoveryDeps, Record<string, never>>
  implements ContentProcessingRecoveryLogicInterface
{
  constructor(deps: ContentProcessingRecoveryDeps) {
    super({ deps, initialState: {} });
  }

  /** An interruption lets the items that already run finish and starts no other. */
  recover(): Effect.Effect<ContentProcessingRecoveryResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { concurrency, sources } = this.deps;
      const updatedSince = Date.now() - RECOVERY_WINDOW_MS;
      const ended = yield* this.endOldRequests(
        new Date(updatedSince).toISOString(),
      );
      const requests = yield* this.deps.storage.contentProcessing
        .listInterruptedRequests({
          updatedSince: new Date(updatedSince).toISOString(),
          excludedSources: sources.excluded,
        })
        .pipe(Effect.retry(DATABASE_RETRY));
      const outcomes = yield* Effect.forEach(
        requests,
        (request) => this.recoverRequest(request, updatedSince),
        { concurrency },
      );
      const embeddings = yield* this.embedPendingEntities(concurrency);
      const count = (outcome: RequestOutcome) =>
        outcomes.filter((entry) => entry === outcome).length;
      const result = {
        unfinishedRequestCount: requests.length,
        resumedRequestCount: count("resumed"),
        endedRequestCount: ended.length,
        failedRequestCount: count("failed"),
        ...embeddings,
      };
      this.deps.services.logger.info(
        "[content-processing-recovery] completed",
        result,
      );
      return result;
    });
  }

  private endOldRequests(updatedBefore: string): Effect.Effect<string[]> {
    const {
      storage,
      services,
      sources,
      isWaitingForPdf,
      isSavedWithoutTags,
      isReplaced,
      recordFailure,
    } = this.deps;
    const error = new Error(
      "This save stopped before it finished. Save the item again to retry.",
    );
    return storage.contentProcessing
      .listOldRequests({
        updatedBefore,
        excludedSources: sources.excluded,
        limit: OLD_ITEM_LIMIT,
      })
      .pipe(
        Effect.retry(DATABASE_RETRY),
        Effect.flatMap((requestIds) =>
          endOldContentProcessingRequests({
            deps: { storage, services },
            kind: "content-processing-recovery",
            requestIds,
            updatedBefore,
            error,
            isOwnedElsewhere: isWaitingForPdf,
            isSavedWithoutTags,
            isReplaced,
            onEnded: (request) => recordFailure(request, error),
          }),
        ),
        // The recent saves must continue all the same.
        Effect.catch((cause) =>
          this.report(cause, "old-requests", {}).pipe(Effect.as([])),
        ),
      );
  }

  private recoverRequest(
    listed: InterruptedContentProcessingRequestRow,
    updatedSince: number,
  ): Effect.Effect<RequestOutcome> {
    const age = Date.now() - Date.parse(listed.updated_at);
    return Effect.sleep(Math.max(0, SETTLE_MS - age)).pipe(
      Effect.andThen(() =>
        Effect.uninterruptible(
          this.deps.services.workOwnership.runIfFree(
            getContentProcessingOwnershipKey(listed.id),
            this.continueRequest(listed.id, updatedSince),
          ),
        ),
      ),
      Effect.map((owned) => (owned.acquired ? owned.result : "skipped")),
      Effect.catch((error) =>
        this.report(error, "request", { processingRequestId: listed.id }).pipe(
          Effect.as("failed" as const),
        ),
      ),
    );
  }

  /** Continues with the first open stage until none is left to continue. */
  private continueRequest(
    requestId: string,
    updatedSince: number,
  ): Effect.Effect<RequestOutcome, unknown> {
    return Effect.gen({ self: this }, function* () {
      const continued = new Set<ContentProcessingStage>();
      let failed = false;
      for (;;) {
        const request = yield* this.loadRequest(requestId);
        const stage = request && getOpenStage(request);
        if (!request || !stage || continued.has(stage)) break;
        // The listing can be old by now, and no older request may start again.
        if (
          continued.size === 0 &&
          Date.parse(request.updated_at) < updatedSince
        ) {
          break;
        }
        // The bulk import runner takes these again with their import.
        if (
          stage === "fetch" &&
          request.source === this.deps.sources.bulkImportItem
        ) {
          break;
        }
        // Tagging runs beside indexing and only a pending stage can start.
        if (request.auto_tagging_status === "running") {
          if (request.auto_tagging_attempts < MAX_STAGE_ATTEMPTS) {
            yield* this.reopenAutoTagging(request);
          } else {
            failed = true;
            yield* this.failStage(
              request,
              "auto_tagging",
              createStoppedError(request.auto_tagging_attempts),
            );
          }
          continue;
        }
        continued.add(stage);
        if (!(yield* this.continueStage(request, stage))) return "failed";
      }
      if (failed) return "failed";
      return continued.size > 0 ? "resumed" : "skipped";
    });
  }

  private continueStage(
    request: ContentProcessingRequestRow,
    stage: ContentProcessingStage,
  ): Effect.Effect<boolean, unknown> {
    const attempts = request[`${stage}_attempts`];
    if (attempts >= MAX_STAGE_ATTEMPTS) {
      return this.failStage(request, stage, createStoppedError(attempts));
    }
    return this.deps.resumeStage(request, stage).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        // The stage still runs elsewhere and reports its own end.
        error instanceof ContentProcessingPendingError
          ? Effect.fail(error)
          : this.failStage(request, stage, error),
      ),
    );
  }

  private failStage(
    request: ContentProcessingRequestRow,
    stage: ContentProcessingStage,
    error: unknown,
  ): Effect.Effect<false, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* this.report(error, "stage", {
        processingRequestId: request.id,
        stage,
      });
      const current = yield* this.loadRequest(request.id);
      // Most stages already recorded their own failure.
      if (current && getOpenStage(current)) {
        yield* this.deps.failStage(current, stage, error);
      }
      return false as const;
    });
  }

  private reopenAutoTagging(
    request: ContentProcessingRequestRow,
  ): Effect.Effect<boolean, unknown> {
    return attempt(() =>
      this.deps.storage.contentProcessing.updateRequestIfUnchanged({
        requestId: request.id,
        updatedAt: request.updated_at,
        patch: { auto_tagging_status: "pending" },
      }),
    );
  }

  private loadRequest(requestId: string) {
    return attempt(() =>
      this.deps.storage.contentProcessing.loadRequest(requestId),
    ).pipe(Effect.retry(DATABASE_RETRY));
  }

  /** Embeds chunks without a save, such as those an admin backfill queued. */
  private embedPendingEntities(concurrency: number) {
    return Effect.gen({ self: this }, function* () {
      const { search } = this.deps.storage;
      if (this.deps.areEmbeddingsDisabled()) {
        return { embeddedEntityCount: 0, failedEmbeddingEntityCount: 0 };
      }
      const pending = yield* attempt(() =>
        search.listEntitiesWithPendingSearchChunkEmbeddings(),
      );
      const indexing = yield* attempt(() =>
        search.listRunningContentIndexingEntityIds(
          pending.map(({ entityId }) => entityId),
        ),
      );
      const outcomes = yield* Effect.forEach(
        pending.filter(({ entityId }) => !indexing.has(entityId)),
        (entity) => this.embedPendingEntity(entity),
        { concurrency },
      );
      return {
        embeddedEntityCount: outcomes.filter((entry) => entry === "resumed")
          .length,
        failedEmbeddingEntityCount: outcomes.filter(
          (entry) => entry === "failed",
        ).length,
      };
    });
  }

  private embedPendingEntity(entity: {
    entityId: string;
    userId: string | null;
  }): Effect.Effect<RequestOutcome> {
    return Effect.uninterruptible(
      this.deps.services.workOwnership.runIfFree(
        `content-embedding:${entity.entityId}`,
        this.deps.embedPendingEntity(entity),
      ),
    ).pipe(
      Effect.map((owned) =>
        owned.acquired ? ("resumed" as const) : ("skipped" as const),
      ),
      Effect.catch((error) =>
        this.report(error, "pending-chunks", {
          entityId: entity.entityId,
        }).pipe(Effect.as("failed" as const)),
      ),
    );
  }

  private report(
    error: unknown,
    step: string,
    extras: Record<string, string>,
  ): Effect.Effect<void> {
    return Effect.sync(() => {
      this.deps.services.logger.error("[content-processing-recovery] failed", {
        step,
        error,
        ...extras,
      });
      this.deps.services.backendSentry.captureException(error, {
        context: `content-processing-recovery:${step}`,
        extras,
      });
    });
  }
}
