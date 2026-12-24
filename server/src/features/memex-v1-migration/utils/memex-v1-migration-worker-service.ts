import { Cause, Effect, Exit, Schedule } from "effect";
import { SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY } from "../../page-interactions/utils/types";
import { failedRunValues } from "../storage/memex-v1-migration-progress-storage";
import { MAX_CONCURRENT_MIGRATION_RUNS } from "../types";
import { persistAnnotations } from "./annotation-import";
import { persistContent } from "./content-import";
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
import { getMigrationErrorMessage } from "./migration-error-message";
import { isContentProcessingPending } from "./migration-item-save";
import { loadProgress, persistProgress } from "./migration-progress";
import {
  confirmRunActive,
  MigrationStoppedError,
  setRunStage,
  updateActiveRun,
} from "./migration-run-state";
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
import { isRetryableSaveDatabaseError } from "./save-retry";
import { persistContentTagRelationships, persistTags } from "./tag-import";

/** All runs together save as many items at once as a bulk import. */
const RUN_CONTENT_CONCURRENCY =
  SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY / MAX_CONCURRENT_MIGRATION_RUNS;
const MAX_STARTS_WITHOUT_PROGRESS = 10;
const TRANSIENT_RETRY = {
  times: 2,
  schedule: Schedule.exponential("1 second"),
  while: isTransientRunError,
};

/**
 * - `skipped`: the run was paused, completed or deleted before it began.
 * - `stopped`: someone paused, ended or deleted it during the import.
 */
type MemexV1RunOutcome = "completed" | "failed" | "skipped" | "stopped";

function isTransientRunError(error: unknown): boolean {
  if (error instanceof MigrationStoppedError) return false;
  return (
    isRetryableSaveDatabaseError(error) ||
    isContentProcessingPending(error) ||
    /fetch failed|\((429|5\d\d)\)/.test(getMigrationErrorMessage(error))
  );
}

function fromPromise<A>(work: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

export class MemexV1MigrationWorkerService {
  private readonly context: MigrationWorkerContext;

  constructor(deps: Omit<MigrationWorkerContext, "progress" | "activity">) {
    this.context = {
      ...deps,
      progress: {
        completedContent: new Map(),
        completedAnnotations: new Set(),
        itemFailures: new Map(),
        requests: new Map(),
        pendingCheckpoints: new Map(),
      },
      activity: { runId: null, stopped: null },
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

  /**
   * Imports the library of one run. It skips the items that an earlier start
   * finished. An interruption leaves the run unfinished, so the next service
   * start resumes it.
   */
  importRun(
    runId: string,
    options: { recovering: boolean },
  ): Effect.Effect<MemexV1RunOutcome, unknown> {
    return Effect.gen({ self: this }, function* () {
      const run = yield* this.context.progressStorage.beginRun(runId, options);
      if (!run) return "skipped";
      this.context.activity.runId = run.id;
      if (run.consecutive_failures > MAX_STARTS_WITHOUT_PROGRESS) {
        return yield* this.failRun(
          run,
          new Error("The migration stopped several times without progress."),
        );
      }
      const exit = yield* this.importLibrary(run).pipe(
        // Some storage reads report a database error as a defect.
        Effect.catchDefect((defect) => Effect.fail(defect)),
        Effect.retry(TRANSIENT_RETRY),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            // Steps that still run as Promises see this and start no more items.
            this.context.activity.stopped = new MigrationStoppedError();
          }),
        ),
        Effect.exit,
      );
      if (Exit.isSuccess(exit)) return "completed";
      if (Cause.hasInterrupts(exit.cause))
        return yield* Effect.failCause(exit.cause);
      return yield* this.failRun(run, Cause.squash(exit.cause));
    });
  }

  private failRun(
    run: MigrationRun,
    error: unknown,
  ): Effect.Effect<MemexV1RunOutcome, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!(error instanceof MigrationStoppedError)) {
        const failure =
          error instanceof Error
            ? error
            : new Error(getMigrationErrorMessage(error));
        this.context.backendSentry.captureException(failure, {
          context: "memex-v1-migration.worker-run",
          extras: {
            runId: run.id,
            destinationUserId: run.destination_user_id,
            legacyFirebaseUid: run.legacy_firebase_uid,
          },
        });
        yield* fromPromise(() =>
          updateActiveRun(
            this.context,
            run.id,
            failedRunValues({
              code: "V1_MIGRATION_FAILED",
              message: failure.message,
            }),
          ),
        );
        return "failed" as const;
      }
      return yield* Effect.fail(error);
    }).pipe(
      Effect.catch((failure) => {
        if (!(failure instanceof MigrationStoppedError))
          return Effect.fail(failure);
        this.context.backendContext.services.logger.warn(
          "[user-data-migration-worker] stopped a run that was paused or ended",
          { runId: run.id },
        );
        return Effect.succeed("stopped" as const);
      }),
    );
  }

  private importLibrary(run: MigrationRun): Effect.Effect<void, unknown> {
    const { context } = this;
    const setStage = (stage: string) =>
      fromPromise(() => setRunStage(context, run.id, stage));
    return Effect.gen(function* () {
      yield* setStage("v1_source_read");
      yield* fromPromise(() => loadProgress(context, run.id));
      const snapshot = yield* fromPromise(() =>
        context.source.readSnapshot(run.legacy_firebase_uid),
      );
      yield* fromPromise(() => confirmRunActive(context, run.id));
      const projection = yield* fromPromise(async () =>
        projectMemexV1Snapshot({
          snapshot,
          destinationUserId: run.destination_user_id,
        }),
      );
      if (projection.content.length === 0) {
        return yield* Effect.fail(
          new Error("V1 source contains no resolvable saved content"),
        );
      }
      yield* setStage("v1_content_processing");
      const resolvedContentIds = yield* persistContent(context, {
        run,
        projection,
        options: {
          continueOnError: true,
          persistProgress: true,
          concurrency: RUN_CONTENT_CONCURRENCY,
        },
      });
      yield* setStage("v1_tags");
      const resolvedTagIds = yield* fromPromise(() =>
        persistTags(context, { run, projection }),
      );
      yield* setStage("v1_annotations");
      yield* fromPromise(() =>
        persistAnnotations(context, {
          run,
          projection,
          resolvedTagIds,
          resolvedContentIds,
          options: { persistProgress: true },
        }),
      );
      yield* setStage("v1_content_tags");
      yield* fromPromise(() =>
        persistContentTagRelationships(context, {
          run,
          projection,
          resolvedTagIds,
          resolvedContentIds,
        }),
      );
      yield* fromPromise(() => persistProgress(context, run.id));
      const summary = yield* fromPromise(() =>
        context.progressStorage.getSummary(run.id),
      );
      const countItems = (state: "failed" | "pending") => {
        const byKind = Object.fromEntries(
          summary
            .filter((row) => Number(row[state]) > 0)
            .map((row) => [row.item_kind, Number(row[state])]),
        );
        return {
          total: Object.values(byKind).reduce((sum, count) => sum + count, 0),
          by_kind: byKind,
        };
      };
      yield* fromPromise(() =>
        updateActiveRun(context, run.id, {
          status: "completed",
          stage: "completed",
          completed_at: new Date().toISOString(),
          failed_at: null,
          consecutive_failures: 0,
          failure_code: null,
          failure_metadata: {
            source_project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
            source_read_counts: projection.sourceReadCounts,
            projected_counts: {
              content: projection.content.length,
              tags: projection.tags.length,
              annotations: projection.annotations.length,
            },
            item_failures: countItems("failed"),
            // Saved items whose media another worker still transcribes. That
            // worker finishes them, so they do not hold the migration open.
            items_still_processing: countItems("pending"),
            skipped: projection.skipped,
          },
        }),
      );
    });
  }
}
