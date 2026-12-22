import { randomUUID } from "node:crypto";
import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import { persistAnnotations } from "./annotation-import";
import { stageContentRequests } from "./content-import";
import { MEMEX_V1_FIREBASE_PROJECT_ID } from "./contracts";
import {
  type MemexV1FailedContentRetryOptions,
  type MemexV1FailedContentRetryResult,
  retryFailedContentItems,
} from "./failed-content-retry";
import {
  type MemexV1FocusedContentOptions,
  type MemexV1FocusedContentResult,
  runFocusedPendingContentItems,
} from "./focused-content-processing";
import {
  type MemexV1AnnotationRepairOptions,
  type MemexV1AnnotationRepairResult,
  repairImportedAnnotations,
} from "./imported-annotation-repair";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import { getMigrationErrorMessage } from "./migration-error-message";
import {
  createItemsStillProcessingError,
  isContentProcessingPending,
} from "./migration-item-save";
import {
  deferForContentProcessing,
  MigrationLeaseLostError,
  renewLease,
  updateRun,
} from "./migration-lease";
import {
  contentManifestProgress,
  loadProgress,
  persistProgress,
} from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import {
  type MemexV1MissingAnnotationParentRepairOptions,
  type MemexV1MissingAnnotationParentRepairResult,
  repairMissingAnnotationParents,
} from "./missing-annotation-parent-repair";
import { projectMemexV1Snapshot } from "./projection";
import {
  type MemexV1SampleMigrationOptions,
  type MemexV1SampleMigrationResult,
  runRepresentativeContentSample,
} from "./representative-content-sample";
import {
  type MemexV1StoredPdfMigrationOptions,
  type MemexV1StoredPdfMigrationResult,
  migrateStoredPdfContent,
} from "./stored-pdf-migration";
import { persistContentTagRelationships, persistTags } from "./tag-import";

export type MemexV1WorkerResult = {
  claimed: number;
  advanced: number;
  failed: number;
};

function retryDelayMilliseconds(failureCount: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, failureCount - 1));
}

export class MemexV1MigrationWorkerService {
  private readonly context: MigrationWorkerContext;

  constructor(deps: Omit<MigrationWorkerContext, "progress" | "lease">) {
    this.context = {
      ...deps,
      progress: {
        completedContent: new Map(),
        completedAnnotations: new Set(),
        itemFailures: new Map(),
        requests: new Map(),
        pendingCheckpoints: new Map(),
      },
      lease: { active: null, error: null },
    };
  }

  async retryFailedContentItems(
    runId: string,
    options?: MemexV1FailedContentRetryOptions,
  ): Promise<MemexV1FailedContentRetryResult> {
    return retryFailedContentItems(this.context, runId, options);
  }

  async migrateStoredPdfContent(
    runId: string,
    options?: MemexV1StoredPdfMigrationOptions,
  ): Promise<MemexV1StoredPdfMigrationResult> {
    return migrateStoredPdfContent(this.context, runId, options);
  }

  async runFocusedPendingContentItems(
    runId: string,
    limit = 300,
    options?: MemexV1FocusedContentOptions,
  ): Promise<MemexV1FocusedContentResult> {
    return runFocusedPendingContentItems(this.context, runId, limit, options);
  }

  async runRepresentativeContentSample(
    runId: string,
    options?: MemexV1SampleMigrationOptions,
  ): Promise<MemexV1SampleMigrationResult> {
    return runRepresentativeContentSample(this.context, runId, options);
  }

  async repairMissingAnnotationParents(
    runId: string,
    options?: MemexV1MissingAnnotationParentRepairOptions,
  ): Promise<MemexV1MissingAnnotationParentRepairResult> {
    return repairMissingAnnotationParents(this.context, runId, options);
  }

  async repairImportedAnnotations(
    runId: string,
    options?: MemexV1AnnotationRepairOptions,
  ): Promise<MemexV1AnnotationRepairResult> {
    return repairImportedAnnotations(this.context, runId, options);
  }

  private async runMigration(
    run: MigrationRun,
    workerId: string,
  ): Promise<void> {
    if (run.stage === "v1_content_processing") {
      // The queue owns item processing at this stage. Avoid loading every
      // request payload just to decide whether the queue is still pending.
      const summary = await this.context.progressStorage.getSummary(run.id);
      if (summary.some((row) => Number(row.pending) > 0)) {
        await deferForContentProcessing(this.context, run.id);
        return;
      }
    }

    await loadProgress(this.context, run.id);
    const contentStagingWasInterrupted = run.stage === "v1_content_staging";
    const contentProgress = contentManifestProgress(this.context);
    if (contentStagingWasInterrupted || contentProgress.total === 0) {
      await updateRun(this.context, run.id, {
        status: "running",
        stage: "v1_source_read",
        started_at: run.started_at ?? new Date().toISOString(),
        failure_code: null,
      });
      const snapshot = await this.context.source.readSnapshot(
        run.legacy_firebase_uid,
      );
      await renewLease(this.context, run.id, workerId);
      await updateRun(this.context, run.id, { stage: "v1_projecting" });
      const projection = await projectMemexV1Snapshot({
        snapshot,
        destinationUserId: run.destination_user_id,
      });
      if (projection.content.length === 0) {
        throw new Error("V1 source contains no resolvable saved content");
      }
      await updateRun(this.context, run.id, { stage: "v1_content_staging" });
      await runBoundaryEffect(
        stageContentRequests(this.context, {
          run,
          items: earliestContentItems(projection.content),
          workerId,
          queued: true,
        }),
      );
      await deferForContentProcessing(this.context, run.id);
      return;
    }

    if (contentProgress.pending > 0) {
      await deferForContentProcessing(this.context, run.id);
      return;
    }

    await updateRun(this.context, run.id, {
      stage: "v1_relationship_source_read",
    });
    const snapshot = await this.context.source.readSnapshot(
      run.legacy_firebase_uid,
    );
    await renewLease(this.context, run.id, workerId);
    const projection = await projectMemexV1Snapshot({
      snapshot,
      destinationUserId: run.destination_user_id,
    });
    const resolvedContentIds = this.context.progress.completedContent;
    await updateRun(this.context, run.id, { stage: "v1_tags" });
    const tagIds = await persistTags(this.context, {
      run,
      projection,
      workerId,
    });
    await updateRun(this.context, run.id, { stage: "v1_annotations" });
    await persistAnnotations(this.context, {
      run,
      projection,
      resolvedTagIds: tagIds,
      resolvedContentIds,
      workerId,
    });
    await updateRun(this.context, run.id, { stage: "v1_content_tags" });
    await persistContentTagRelationships(this.context, {
      run,
      projection,
      resolvedTagIds: tagIds,
      resolvedContentIds,
      workerId,
    });
    await loadProgress(this.context, run.id);
    const summary = await this.context.progressStorage.getSummary(run.id);
    if (summary.some((row) => row.pending > 0)) {
      throw createItemsStillProcessingError(run.id);
    }
    if (this.context.progress.itemFailures.size > 0) {
      await persistProgress(this.context, run.id);
    }
    const failedItemsByKind = Object.fromEntries(
      summary
        .filter((row) => row.failed > 0)
        .map((row) => [row.item_kind, Number(row.failed)]),
    );
    const failedItemCount = Object.values(failedItemsByKind).reduce(
      (total, count) => total + count,
      0,
    );
    await updateRun(this.context, run.id, {
      status: "completed",
      stage: "completed",
      completed_at: new Date().toISOString(),
      failed_at: null,
      consecutive_failures: 0,
      lease_owner: null,
      lease_expires_at: null,
      failure_code: null,
      failure_metadata: {
        source_project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
        source_read_counts: projection.sourceReadCounts,
        projected_counts: {
          content: projection.content.length,
          tags: projection.tags.length,
          annotations: projection.annotations.length,
        },
        item_failures: {
          total: failedItemCount,
          by_kind: failedItemsByKind,
        },
        skipped: projection.skipped,
      },
    });
  }

  async runBatch(batchSize = 1): Promise<MemexV1WorkerResult> {
    const workerId = randomUUID();
    const { data, error } = await this.context.db.rpc(
      "claim_user_data_migration_runs",
      {
        p_lease_owner: workerId,
        p_limit: Math.max(1, Math.min(batchSize, 5)),
        p_lease_seconds: 600,
      },
    );
    if (error) throw error;
    const runs = (data ?? []) as MigrationRun[];
    let advanced = 0;
    let failed = 0;
    for (const run of runs) {
      this.context.lease.active = { runId: run.id, workerId };
      this.context.lease.error = null;
      let heartbeat = Promise.resolve();
      const heartbeatTimer = setInterval(() => {
        heartbeat = heartbeat
          .then(async () => {
            await renewLease(this.context, run.id, workerId);
            await persistProgress(this.context, run.id);
          })
          .catch((error: unknown) => {
            this.context.lease.error = error;
            if (!(error instanceof MigrationLeaseLostError)) {
              this.context.backendSentry.captureException(
                error instanceof Error
                  ? error
                  : new Error(getMigrationErrorMessage(error)),
                {
                  context: "memex-v1-migration.heartbeat",
                  extras: { runId: run.id },
                },
              );
            }
          });
      }, 30_000);
      try {
        await this.runMigration(run, workerId);
        advanced += 1;
      } catch (error) {
        if (
          error instanceof MigrationLeaseLostError ||
          this.context.lease.error
        ) {
          this.context.backendContext.services.logger.warn(
            "[user-data-migration-worker] stopped run because its lease was lost or paused",
            { runId: run.id },
          );
          continue;
        }
        if (isContentProcessingPending(error)) {
          await updateRun(this.context, run.id, {
            stage: "retry_wait",
            next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
            lease_owner: null,
            lease_expires_at: null,
          });
          continue;
        }
        failed += 1;
        const normalizedError =
          error instanceof Error
            ? error
            : new Error(getMigrationErrorMessage(error));
        this.context.backendSentry.captureException(normalizedError, {
          context: "memex-v1-migration.worker-run",
          extras: {
            runId: run.id,
            destinationUserId: run.destination_user_id,
            legacyFirebaseUid: run.legacy_firebase_uid,
          },
        });
        const failureCount = run.consecutive_failures + 1;
        const terminal = failureCount >= 10;
        await updateRun(this.context, run.id, {
          status: terminal ? "failed" : "running",
          stage: terminal ? "failed" : "retry_wait",
          consecutive_failures: failureCount,
          next_attempt_at: new Date(
            Date.now() + retryDelayMilliseconds(failureCount),
          ).toISOString(),
          lease_owner: null,
          lease_expires_at: null,
          failed_at: terminal ? new Date().toISOString() : null,
          failure_code: terminal ? "V1_MIGRATION_FAILED" : "V1_MIGRATION_RETRY",
          failure_metadata: {
            support_message: normalizedError.message.slice(0, 500),
          },
        });
      } finally {
        clearInterval(heartbeatTimer);
        await heartbeat;
        this.context.lease.active = null;
        this.context.lease.error = null;
      }
    }
    return { claimed: runs.length, advanced, failed };
  }
}
