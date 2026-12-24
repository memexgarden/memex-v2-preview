import { Effect, Result, Semaphore } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { ContentBodiesWorkflow } from "../../content-bodies/types";
import { DATABASE_RETRY } from "../../core/utils/attempt";
import { getErrorMessage } from "../../core/utils/error-message";
import { onStop, stopWithin } from "../../core/utils/stop-within";
import type { NamedEntityIndexingJobUpdate } from "../storage/types";
import type {
  NamedEntityBatchLimits,
  NamedEntityResolutionWorkflow,
} from "../types";
import { dedupeNamedEntityMentions } from "../utils/extract-named-entity-batch";
import { buildNamedEntityExtractionPlan } from "../utils/extraction-plan";
import type {
  ContentEntityRow,
  ExtractionBatchJobRow,
  NamedEntityIndexingJobRow,
} from "../utils/named-entity-indexing-types";
import type { ExtractionBatchLogging } from "../utils/extraction-batch-logging";
import { serializeUnit } from "../utils/extraction-batch-units";
import { fromPromise } from "../utils/from-promise";
import {
  buildContentRow,
  isCurrentGeneration,
  loadContentEntity,
  patchContentEntityMetadata,
} from "../utils/indexed-content-entity";
import {
  loadSearchChunks,
  loadUnfinishedExtractionBatches,
  loadUnfinishedIndexingJob,
  loadUnitsById,
} from "../utils/indexing-job-records";
import { processExtractionBatch } from "../utils/process-extraction-batch";
import { loadStagedMentions } from "../utils/staged-mentions";

const RETRY_BASE_DELAY_MS = 1_000;
const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1_000;
// The watchdog of the launcher kills the worker 10 seconds after it asked it
// to stop, and the supervisor after 15.
const STOP_LIMIT = "8 seconds";

type NamedEntityIndexingLogicProps = BackendLogicProps<
  "namedEntitiesIndexing",
  "openRouter" | "logger"
> & {
  contentBodies: ContentBodiesWorkflow;
  batchLimits: NamedEntityBatchLimits;
  batchLogging: ExtractionBatchLogging;
  /** Extraction requests to the model at one time, for all items together. */
  extractionRequestConcurrency: number;
  retryBaseDelayMs?: number;
  resolution: NamedEntityResolutionWorkflow;
};

type JobOutcome = "completed" | "cancelled" | "failed";

export class NamedEntityIndexingLogic extends Logic<
  NamedEntityIndexingLogicProps,
  Record<string, never>
> {
  private readonly extractionRequests: Semaphore.Semaphore;
  /**
   * Each resolution chooses from the entities that exist when it starts. Two
   * at once can each create an entity for a different spelling of one name.
   */
  private readonly resolutionSlot = Semaphore.makeUnsafe(1);

  constructor(deps: NamedEntityIndexingLogicProps) {
    super({ deps, initialState: {} });
    this.extractionRequests = Semaphore.makeUnsafe(
      deps.extractionRequestConcurrency,
    );
  }

  listUnfinishedJobIds(): Effect.Effect<string[], unknown> {
    return Effect.suspend(() =>
      this.deps.storage.namedEntitiesIndexing.listUnfinishedIndexingJobIds({
        updatedSince: new Date(Date.now() - RECOVERY_WINDOW_MS).toISOString(),
      }),
    );
  }

  /** Extracts and resolves the entities of one item. Repeating it is safe. */
  indexJob(
    jobId: string,
  ): Effect.Effect<JobOutcome | "already_ended", unknown> {
    return stopWithin(this.runJob(jobId), {
      limit: STOP_LIMIT,
      onLimit: () =>
        this.deps.services.logger.warn(
          "Named entity indexing stopped before a write ended",
          { jobId },
        ),
    });
  }

  private runJob(
    jobId: string,
  ): Effect.Effect<JobOutcome | "already_ended", unknown> {
    return Effect.gen({ self: this }, function* () {
      let job = yield* loadUnfinishedIndexingJob({
        storage: this.deps.storage.namedEntitiesIndexing,
        jobId,
      });
      if (!job) {
        return "already_ended";
      }
      let lastError = "The process stopped during the last attempt";
      while (job.attempts < job.max_attempts) {
        if (job.attempts > 0) {
          yield* Effect.sleep(
            (this.deps.retryBaseDelayMs ?? RETRY_BASE_DELAY_MS) *
              2 ** (job.attempts - 1),
          );
        }
        const attempt: NamedEntityIndexingJobRow = {
          ...job,
          attempts: job.attempts + 1,
        };
        const result = yield* Effect.result(this.runAttempt(attempt));
        if (Result.isSuccess(result)) {
          return result.success;
        }
        const error = result.failure;
        lastError = yield* fromPromise(() => getErrorMessage(error));
        this.deps.services.logger.error("Named entity indexing attempt error", {
          jobId,
          contentEntityId: job.entity_id,
          attempt: attempt.attempts,
          error,
        });
        yield* this.updateJob(job, { last_error: lastError });
        job = attempt;
      }
      return yield* this.failJob(job, lastError);
    });
  }

  /**
   * The attempt counts before its work starts, so an item that crashes the
   * process reaches the limit. An orderly stop gives the attempt back.
   */
  private runAttempt(
    job: NamedEntityIndexingJobRow,
  ): Effect.Effect<JobOutcome, unknown> {
    const now = new Date().toISOString();
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen({ self: this }, function* () {
        const isUnfinished = yield* this.updateJob(job, {
          status: "extracting",
          attempts: job.attempts,
          finished_at: null,
          next_retry_at: null,
          ...(job.attempts === 1
            ? { started_at: now, extraction_started_at: now }
            : {}),
        });
        if (!isUnfinished) return "cancelled";
        return yield* onStop(restore(this.extractAndResolve(job)), () =>
          this.giveAttemptBack(job),
        );
      }),
    );
  }

  private giveAttemptBack(job: NamedEntityIndexingJobRow): Effect.Effect<void> {
    return this.updateJob(job, { attempts: job.attempts - 1 }).pipe(
      Effect.retry(DATABASE_RETRY),
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() =>
          this.deps.services.logger.warn(
            "Named entity indexing could not give the attempt back",
            { jobId: job.id, error },
          ),
        ),
      ),
    );
  }

  private extractAndResolve(
    job: NamedEntityIndexingJobRow,
  ): Effect.Effect<JobOutcome, unknown> {
    return Effect.gen({ self: this }, function* () {
      const isExtracted = yield* this.extract(job);
      return isExtracted
        ? yield* this.resolutionSlot.withPermit(this.resolve(job))
        : "cancelled";
    });
  }

  private extract(
    job: NamedEntityIndexingJobRow,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const storage = this.deps.storage.namedEntitiesIndexing;
      const contentEntity = yield* this.loadCurrentContent(job);
      if (!contentEntity) {
        return false;
      }
      yield* this.patchMetadata(job, {
        named_entity_status: "extracting",
        named_entity_error: null,
      });
      yield* this.ensureExtractionBatchJobs({ job, contentEntity });

      const batches = yield* loadUnfinishedExtractionBatches({ storage, job });
      const errors = yield* Effect.forEach(
        batches,
        (batchJob) =>
          this.extractBatch({ job, contentType: contentEntity.type, batchJob }),
        { concurrency: "unbounded" },
      );
      const messages = new Set(errors.filter((error) => error !== null));
      if (messages.size > 0) {
        return yield* Effect.fail(new Error([...messages].join("\n")));
      }
      return true;
    });
  }

  /** Returns the error, so that the other batches of the item still finish. */
  private extractBatch({
    job,
    contentType,
    batchJob,
  }: {
    job: NamedEntityIndexingJobRow;
    contentType: string;
    batchJob: ExtractionBatchJobRow;
  }): Effect.Effect<string | null, unknown> {
    const { services, storage, batchLogging } = this.deps;
    return this.extractionRequests
      .withPermit(
        processExtractionBatch({
          storage: storage.namedEntitiesIndexing,
          openRouter: services.openRouter,
          logger: services.logger,
          batchLogging,
          job,
          contentType,
          batchJob,
        }),
      )
      .pipe(
        Effect.as(null),
        Effect.catch((error) =>
          Effect.gen(function* () {
            services.logger.error("Named entity extraction batch error", {
              error,
            });
            const message = yield* fromPromise(() => getErrorMessage(error));
            const isLastAttempt = job.attempts >= job.max_attempts;
            yield* fromPromise(() =>
              storage.namedEntitiesIndexing.updateExtractionBatchJob(
                batchJob.id,
                {
                  status: isLastAttempt ? "failed" : "pending",
                  attempts: batchJob.attempts + 1,
                  last_error: message,
                  finished_at: isLastAttempt ? new Date().toISOString() : null,
                },
              ),
            );
            return message;
          }),
        ),
      );
  }

  private resolve(
    job: NamedEntityIndexingJobRow,
  ): Effect.Effect<JobOutcome, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { resolution, services } = this.deps;
      const storage = this.deps.storage.namedEntitiesIndexing;
      const contentEntity = yield* this.loadCurrentContent(job);
      if (!contentEntity) {
        return "cancelled";
      }
      const startedAt = new Date().toISOString();
      yield* this.updateJob(job, {
        status: "resolving",
        extraction_finished_at: startedAt,
        resolution_started_at: startedAt,
      });
      yield* this.patchMetadata(job, {
        named_entity_status: "resolving",
        named_entity_error: null,
      });

      const contentRow = buildContentRow(contentEntity);
      const unitsById = yield* fromPromise(() =>
        loadUnitsById({ storage, job }),
      );
      const mentions = dedupeNamedEntityMentions(
        yield* fromPromise(() => loadStagedMentions({ storage, job })),
      );
      const { resolvedMentions, skippedMentions } = yield* fromPromise(() =>
        resolution.resolveMentions({
          userId: job.user_id,
          contentRow,
          mentions,
          unitsById,
        }),
      );
      if (!(yield* this.loadCurrentContent(job))) {
        return "cancelled";
      }

      // A stop between the clear and the insert would lose the old entities.
      yield* Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          yield* fromPromise(() =>
            resolution.persistResolution({
              userId: job.user_id,
              contentEntityId: job.entity_id,
              contentRow,
              unitsById,
              resolvedMentions,
              skippedMentions,
            }),
          );
          yield* this.completeJob(job);
        }),
      );
      services.logger.warn("Named entity resolution completed", {
        contentEntityId: job.entity_id,
        mentionCount: mentions.length,
        resolvedCount: resolvedMentions.length,
        skippedCount: skippedMentions.length,
      });
      return "completed";
    });
  }

  private ensureExtractionBatchJobs({
    job,
    contentEntity,
  }: {
    job: NamedEntityIndexingJobRow;
    contentEntity: ContentEntityRow;
  }): Effect.Effect<void, unknown> {
    const storage = this.deps.storage.namedEntitiesIndexing;
    return Effect.gen({ self: this }, function* () {
      if (yield* fromPromise(() => storage.hasExtractionBatchJobs(job.id))) {
        return;
      }

      const chunks = yield* fromPromise(() =>
        loadSearchChunks({ storage, entityId: job.entity_id }),
      );
      const plan = buildNamedEntityExtractionPlan({
        batchLimits: this.deps.batchLimits,
        contentRow: buildContentRow(contentEntity),
        chunks,
      });

      this.deps.services.logger.warn("Named entity extraction prepared", {
        contentEntityId: job.entity_id,
        extractionClass: plan.extractionClass,
        chunkCount: plan.chunkCount,
        charCount: plan.totalChars,
        batchCount: plan.batches.length,
        selectedUnitCount: plan.selectedUnits.length,
        selectedCharCount: plan.selectedChars,
        prefilterSkippedUnits: plan.prefilterSkippedUnits,
        prefilterSkipReasons: plan.prefilterSkipReasons,
      });

      if (plan.batches.length === 0) {
        return;
      }

      yield* fromPromise(() =>
        storage.insertExtractionBatchJobs(
          plan.batches.map((batch, index) => ({
            parentJobId: job.id,
            contentEntityId: job.entity_id,
            userId: job.user_id,
            batchIndex: index,
            units: batch.map(serializeUnit),
            status: "pending",
            attempts: 0,
            maxAttempts: job.max_attempts,
          })),
        ),
      ).pipe(Effect.uninterruptible);
    });
  }

  /** Cancels the job and returns null when a newer generation replaced it. */
  private loadCurrentContent(
    job: NamedEntityIndexingJobRow,
  ): Effect.Effect<ContentEntityRow | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const storage = this.deps.storage.namedEntitiesIndexing;
      const contentEntity = yield* fromPromise(() =>
        loadContentEntity({ storage, entityId: job.entity_id }),
      );
      if (contentEntity && isCurrentGeneration({ contentEntity, job })) {
        return contentEntity;
      }
      yield* this.updateJob(job, {
        status: "cancelled",
        finished_at: new Date().toISOString(),
        last_error: contentEntity
          ? "Named entity indexing generation is stale"
          : "Content entity no longer exists",
      });
      return null;
    });
  }

  private completeJob(
    job: NamedEntityIndexingJobRow,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const now = new Date().toISOString();
      yield* this.updateJob(job, {
        status: "completed",
        resolution_finished_at: now,
        finished_at: now,
        last_error: null,
      });
      yield* this.patchMetadata(job, {
        named_entity_status: "completed",
        named_entity_error: null,
        named_entity_completed_at: now,
      });
    });
  }

  private failJob(
    job: NamedEntityIndexingJobRow,
    errorMessage: string,
  ): Effect.Effect<"failed", unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* this.updateJob(job, {
        status: "failed",
        last_error: errorMessage,
        finished_at: new Date().toISOString(),
      });
      yield* this.patchMetadata(job, {
        named_entity_status: "failed",
        named_entity_error: errorMessage,
      });
      return "failed" as const;
    });
  }

  private updateJob(
    job: NamedEntityIndexingJobRow,
    update: NamedEntityIndexingJobUpdate,
  ): Effect.Effect<boolean, unknown> {
    return Effect.suspend(() =>
      this.deps.storage.namedEntitiesIndexing.updateUnfinishedIndexingJob(
        job.id,
        update,
      ),
    );
  }

  private patchMetadata(
    job: NamedEntityIndexingJobRow,
    metadataPatch: Record<string, unknown>,
  ): Effect.Effect<void, unknown> {
    return fromPromise(() =>
      patchContentEntityMetadata({
        storage: this.deps.storage.namedEntitiesIndexing,
        contentBodies: this.deps.contentBodies,
        entityId: job.entity_id,
        indexingGenerationId: job.indexing_generation_id,
        metadataPatch,
      }),
    );
  }
}
