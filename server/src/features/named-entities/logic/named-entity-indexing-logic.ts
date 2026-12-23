import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { ContentBodiesWorkflow } from "../../content-bodies/types";
import { getErrorMessage } from "../../core/utils/error-message";
import type {
  NamedEntityBatchLimits,
  NamedEntityResolutionWorkflow,
} from "../types";
import { dedupeNamedEntityMentions } from "../utils/extract-named-entity-batch";
import { buildNamedEntityExtractionPlan } from "../utils/extraction-plan";
import {
  calculateRetryDelayMs,
  type ContentEntityRow,
  type ExtractionBatchJobRow,
  type NamedEntityIndexingJobRow,
} from "../utils/named-entity-indexing-types";
import type { ExtractionBatchLogging } from "../utils/extraction-batch-logging";
import { serializeUnit } from "../utils/extraction-batch-units";
import {
  buildContentRow,
  isCurrentGeneration,
  loadContentEntity,
  patchContentEntityMetadata,
} from "../utils/indexed-content-entity";
import {
  getBatchStatusCounts,
  loadClaimedExtractionJobs,
  loadClaimedResolutionJob,
  loadPendingExtractionBatches,
  loadSearchChunks,
  loadUnitsById,
} from "../utils/indexing-job-records";
import { processExtractionBatch } from "../utils/process-extraction-batch";
import { loadStagedMentions } from "../utils/staged-mentions";

const DEFAULT_EXTRACTION_JOB_LIMIT = 10;
const DEFAULT_EXTRACTION_BATCH_CONCURRENCY = 20;

type NamedEntityIndexingLogicProps = BackendLogicProps<
  "namedEntitiesIndexing",
  "openRouter" | "logger"
> & {
  contentBodies: ContentBodiesWorkflow;
  batchLimits: NamedEntityBatchLimits;
  batchLogging: ExtractionBatchLogging;
  resolution: NamedEntityResolutionWorkflow;
};

function calculateNamedEntityExtractionBatchConcurrency(params: {
  claimedJobCount: number;
  jobLimit: number;
  batchConcurrency: number;
}): number {
  const normalizedClaimedJobCount = Math.max(
    1,
    Math.trunc(params.claimedJobCount),
  );
  const normalizedJobLimit = Math.max(1, Math.trunc(params.jobLimit));
  const normalizedBatchConcurrency = Math.max(
    1,
    Math.trunc(params.batchConcurrency),
  );
  const globalConcurrencyBudget =
    normalizedJobLimit * normalizedBatchConcurrency;

  return Math.max(
    1,
    Math.floor(globalConcurrencyBudget / normalizedClaimedJobCount),
  );
}

export class NamedEntityIndexingLogic extends Logic<
  NamedEntityIndexingLogicProps,
  Record<string, never>
> {
  constructor(deps: NamedEntityIndexingLogicProps) {
    super({ deps, initialState: {} });
  }

  async drainExtractionJobs(params: {
    limit?: number;
    batchConcurrency?: number;
  }): Promise<{ claimed: number; completed: number; failed: number }> {
    const deps = this.deps;
    const limit = params.limit ?? DEFAULT_EXTRACTION_JOB_LIMIT;
    const jobs = await loadClaimedExtractionJobs({
      storage: deps.storage.namedEntitiesIndexing,
      limit,
    });
    const batchConcurrency =
      params.batchConcurrency ?? DEFAULT_EXTRACTION_BATCH_CONCURRENCY;
    const effectiveBatchConcurrency =
      calculateNamedEntityExtractionBatchConcurrency({
        claimedJobCount: jobs.length,
        jobLimit: limit,
        batchConcurrency,
      });
    const results = await Promise.all(
      jobs.map((job) =>
        this.drainNamedEntityExtractionJob({
          job,
          batchConcurrency: effectiveBatchConcurrency,
        }),
      ),
    );

    return {
      claimed: jobs.length,
      completed: results.filter((result) => result === "completed").length,
      failed: results.filter((result) => result === "failed").length,
    };
  }

  async drainResolutionJobs(): Promise<{
    claimed: number;
    completed: number;
    failed: number;
  }> {
    const deps = this.deps;
    const job = await loadClaimedResolutionJob({
      storage: deps.storage.namedEntitiesIndexing,
    });
    if (!job) {
      return {
        claimed: 0,
        completed: 0,
        failed: 0,
      };
    }

    try {
      const didComplete = await this.processResolutionJob({
        job,
      });
      return {
        claimed: 1,
        completed: didComplete ? 1 : 0,
        failed: 0,
      };
    } catch (error) {
      const message = await getErrorMessage(error);
      this.deps.services.logger.error("Named entity resolution job error", {
        error,
      });
      await this.failOrRetryParentJob({
        job,
        errorMessage: message,
      });
      return {
        claimed: 1,
        completed: 0,
        failed: 1,
      };
    }
  }

  private async drainNamedEntityExtractionJob(params: {
    job: NamedEntityIndexingJobRow;
    batchConcurrency: number;
  }): Promise<"completed" | "failed" | "incomplete"> {
    try {
      const didComplete = await this.processExtractionJob({
        job: params.job,
        batchConcurrency: params.batchConcurrency,
      });
      return didComplete ? "completed" : "incomplete";
    } catch (error) {
      const message = await getErrorMessage(error);
      this.deps.services.logger.error("Named entity extraction job error", {
        error,
      });
      await this.failOrRetryParentJob({
        job: params.job,
        errorMessage: message,
      });
      return "failed";
    }
  }

  private async processExtractionJob(params: {
    job: NamedEntityIndexingJobRow;
    batchConcurrency: number;
  }): Promise<boolean> {
    const deps = this.deps;
    const contentEntity = await loadContentEntity({
      storage: deps.storage.namedEntitiesIndexing,
      entityId: params.job.entity_id,
    });
    if (!contentEntity) {
      await this.cancelStaleJob({
        job: params.job,
        reason: "Content entity no longer exists",
      });
      return false;
    }

    if (
      !(await isCurrentGeneration({
        storage: deps.storage.namedEntitiesIndexing,
        job: params.job,
      }))
    ) {
      await this.cancelStaleJob({
        job: params.job,
        reason: "Named entity indexing generation is stale",
      });
      return false;
    }

    await patchContentEntityMetadata({
      storage: deps.storage.namedEntitiesIndexing,
      contentBodies: deps.contentBodies,
      entityId: params.job.entity_id,
      indexingGenerationId: params.job.indexing_generation_id,
      metadataPatch: {
        named_entity_status: "extracting",
        named_entity_error: null,
      },
    });

    await this.ensureExtractionBatchJobs({
      job: params.job,
      contentEntity,
    });
    await deps.storage.namedEntitiesIndexing.resetRunningExtractionBatches(
      params.job.id,
    );

    const pendingBatches = await loadPendingExtractionBatches({
      storage: deps.storage.namedEntitiesIndexing,
      job: params.job,
    });
    for (
      let index = 0;
      index < pendingBatches.length;
      index += params.batchConcurrency
    ) {
      const group = pendingBatches.slice(
        index,
        index + params.batchConcurrency,
      );
      const results = await Promise.allSettled(
        group.map((batchJob) =>
          processExtractionBatch({
            storage: deps.storage.namedEntitiesIndexing,
            openRouter: deps.services.openRouter,
            logger: deps.services.logger,
            batchLogging: deps.batchLogging,
            job: params.job,
            contentType: contentEntity.type,
            batchJob,
          }),
        ),
      );
      const failedBatchStates: Array<{
        message: string;
        failedPermanently: boolean;
      }> = [];
      for (const [resultIndex, result] of results.entries()) {
        if (result.status === "fulfilled") {
          continue;
        }
        const batchJob = group[resultIndex];
        const message = await getErrorMessage(result.reason);
        deps.services.logger.error("Named entity extraction batch error", {
          error: result.reason,
        });
        const failedPermanently = await this.failOrRetryBatchJob({
          batchJob,
          errorMessage: message,
        });
        failedBatchStates.push({
          message,
          failedPermanently,
        });
      }

      if (failedBatchStates.length > 0) {
        const permanentlyFailedBatch = failedBatchStates.find(
          (state) => state.failedPermanently,
        );
        if (permanentlyFailedBatch) {
          await this.failOrRetryParentJob({
            job: params.job,
            errorMessage: permanentlyFailedBatch.message,
          });
          return false;
        }
        const storage = deps.storage.namedEntitiesIndexing;
        // Unattempted batches must not bypass the scheduled backoff.
        const retryAt = await storage.loadNextPendingExtractionBatchRetryAt(
          params.job.id,
          { nullsFirst: false },
        );
        const lastError = failedBatchStates
          .map((state) => state.message)
          .join("\n");
        await deps.storage.namedEntitiesIndexing.updateIndexingJob(
          params.job.id,
          {
            status: "pending_extraction",
            last_error: lastError,
            next_retry_at: retryAt,
          },
        );
        return false;
      }
    }

    const counts = await getBatchStatusCounts({
      storage: deps.storage.namedEntitiesIndexing,
      job: params.job,
    });
    if ((counts.get("failed") ?? 0) > 0) {
      await this.failOrRetryParentJob({
        job: params.job,
        errorMessage: "One or more named entity extraction batches failed",
      });
      return false;
    }
    if ((counts.get("pending") ?? 0) > 0) {
      const storage = deps.storage.namedEntitiesIndexing;
      const retryAt = await storage.loadNextPendingExtractionBatchRetryAt(
        params.job.id,
      );
      await storage.updateIndexingJob(params.job.id, {
        status: "pending_extraction",
        next_retry_at: retryAt,
      });
      return false;
    }
    if ((counts.get("running") ?? 0) > 0) {
      return false;
    }

    await this.markExtractionComplete(params.job);
    return true;
  }

  private async processResolutionJob(params: {
    job: NamedEntityIndexingJobRow;
  }): Promise<boolean> {
    const deps = this.deps;
    const contentEntity = await loadContentEntity({
      storage: deps.storage.namedEntitiesIndexing,
      entityId: params.job.entity_id,
    });
    if (!contentEntity) {
      await this.cancelStaleJob({
        job: params.job,
        reason: "Content entity no longer exists",
      });
      return false;
    }

    if (
      !(await isCurrentGeneration({
        storage: deps.storage.namedEntitiesIndexing,
        job: params.job,
      }))
    ) {
      await this.cancelStaleJob({
        job: params.job,
        reason: "Named entity indexing generation is stale",
      });
      return false;
    }

    await patchContentEntityMetadata({
      storage: deps.storage.namedEntitiesIndexing,
      contentBodies: deps.contentBodies,
      entityId: params.job.entity_id,
      indexingGenerationId: params.job.indexing_generation_id,
      metadataPatch: {
        named_entity_status: "resolving",
        named_entity_error: null,
      },
    });

    const contentRow = buildContentRow(contentEntity);
    const unitsById = await loadUnitsById({
      storage: deps.storage.namedEntitiesIndexing,
      job: params.job,
    });
    const mentions = dedupeNamedEntityMentions(
      await loadStagedMentions({
        storage: deps.storage.namedEntitiesIndexing,
        job: params.job,
      }),
    );
    const resolutionResult = await deps.resolution.resolveMentions({
      userId: params.job.user_id,
      contentRow,
      mentions,
      unitsById,
    });
    if (
      !(await isCurrentGeneration({
        storage: deps.storage.namedEntitiesIndexing,
        job: params.job,
      }))
    ) {
      await this.cancelStaleJob({
        job: params.job,
        reason: "Named entity indexing generation became stale",
      });
      return false;
    }

    await deps.resolution.persistResolution({
      userId: params.job.user_id,
      contentEntityId: params.job.entity_id,
      contentRow,
      unitsById,
      resolvedMentions: resolutionResult.resolvedMentions,
      skippedMentions: resolutionResult.skippedMentions,
    });
    await this.completeJob(params.job);
    deps.services.logger.warn("Named entity resolution completed", {
      contentEntityId: params.job.entity_id,
      mentionCount: mentions.length,
      resolvedCount: resolutionResult.resolvedMentions.length,
      skippedCount: resolutionResult.skippedMentions.length,
    });
    return true;
  }

  private async ensureExtractionBatchJobs({
    job,
    contentEntity,
  }: {
    job: NamedEntityIndexingJobRow;
    contentEntity: ContentEntityRow;
  }): Promise<void> {
    const storage = this.deps.storage.namedEntitiesIndexing;
    if (await storage.hasExtractionBatchJobs(job.id)) {
      return;
    }

    const chunks = await loadSearchChunks({
      storage,
      entityId: job.entity_id,
    });
    const contentRow = buildContentRow(contentEntity);
    const plan = buildNamedEntityExtractionPlan({
      batchLimits: this.deps.batchLimits,
      contentRow,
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

    await storage.insertExtractionBatchJobs(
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
    );
  }

  private async markExtractionComplete(
    job: NamedEntityIndexingJobRow,
  ): Promise<void> {
    await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(job.id, {
      status: "pending_resolution",
      extraction_finished_at: new Date().toISOString(),
      last_error: null,
      next_retry_at: null,
    });

    await patchContentEntityMetadata({
      storage: this.deps.storage.namedEntitiesIndexing,
      contentBodies: this.deps.contentBodies,
      entityId: job.entity_id,
      indexingGenerationId: job.indexing_generation_id,
      metadataPatch: {
        named_entity_status: "pending_resolution",
        named_entity_error: null,
      },
    });
  }

  private async completeJob(job: NamedEntityIndexingJobRow): Promise<void> {
    const now = new Date().toISOString();
    await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(job.id, {
      status: "completed",
      resolution_finished_at: now,
      finished_at: now,
      last_error: null,
      next_retry_at: null,
    });

    await patchContentEntityMetadata({
      storage: this.deps.storage.namedEntitiesIndexing,
      contentBodies: this.deps.contentBodies,
      entityId: job.entity_id,
      indexingGenerationId: job.indexing_generation_id,
      metadataPatch: {
        named_entity_status: "completed",
        named_entity_error: null,
        named_entity_completed_at: now,
      },
    });
  }

  private async cancelStaleJob({
    job,
    reason,
  }: {
    job: NamedEntityIndexingJobRow;
    reason: string;
  }): Promise<void> {
    await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(job.id, {
      status: "cancelled",
      finished_at: new Date().toISOString(),
      last_error: reason,
      next_retry_at: null,
    });
  }

  private async failOrRetryParentJob({
    job,
    errorMessage,
  }: {
    job: NamedEntityIndexingJobRow;
    errorMessage: string;
  }): Promise<void> {
    const nextAttempt = job.attempts + 1;
    const shouldFailPermanently = nextAttempt >= job.max_attempts;
    const retryAt = shouldFailPermanently
      ? null
      : new Date(Date.now() + calculateRetryDelayMs(nextAttempt)).toISOString();

    await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(job.id, {
      status: shouldFailPermanently ? "failed" : "pending_extraction",
      attempts: nextAttempt,
      last_error: errorMessage,
      next_retry_at: retryAt,
      finished_at: shouldFailPermanently ? new Date().toISOString() : null,
    });

    await patchContentEntityMetadata({
      storage: this.deps.storage.namedEntitiesIndexing,
      contentBodies: this.deps.contentBodies,
      entityId: job.entity_id,
      indexingGenerationId: job.indexing_generation_id,
      metadataPatch: {
        named_entity_status: shouldFailPermanently ? "failed" : "queued",
        named_entity_error: errorMessage,
      },
    });
  }

  private async failOrRetryBatchJob({
    batchJob,
    errorMessage,
  }: {
    batchJob: ExtractionBatchJobRow;
    errorMessage: string;
  }): Promise<boolean> {
    const nextAttempt = batchJob.attempts + 1;
    const failedPermanently = nextAttempt >= batchJob.max_attempts;
    const retryAt = failedPermanently
      ? null
      : new Date(Date.now() + calculateRetryDelayMs(nextAttempt)).toISOString();

    await this.deps.storage.namedEntitiesIndexing.updateExtractionBatchJob(
      batchJob.id,
      {
        status: failedPermanently ? "failed" : "pending",
        attempts: nextAttempt,
        last_error: errorMessage,
        next_retry_at: retryAt,
        finished_at: failedPermanently ? new Date().toISOString() : null,
      },
    );

    return failedPermanently;
  }
}
