import { Effect } from "effect";
import { createRunnerLogger } from "../../utils/runner-logger";
import type { MemexV1MigrationRecoveryLogic } from "../../../memex-v1-migration/logic/memex-v1-migration-recovery-logic";
import type { MemexV1MigrationWorkerService } from "../../../memex-v1-migration/utils/memex-v1-migration-worker-service";
import { MAX_CONCURRENT_MIGRATION_RUNS } from "../../../memex-v1-migration/types";
import type { WorkOwnershipServiceInterface } from "../../../core/services/types";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../../core/utils/boundary-effect";
import { getWorkerPayload, parsePositiveInteger } from "../../types";
import {
  createDirectWork,
  WorkerStoppingError,
} from "../../../core/utils/direct-work";

const RUNNER_NAME = "user-data-migration";

type MigrationLogic = Pick<
  MemexV1MigrationWorkerService,
  | "importRun"
  | "retryFailedContentItems"
  | "repairImportedAnnotations"
  | "repairMissingAnnotationParents"
  | "runFocusedPendingContentItems"
  | "migrateStoredPdfContent"
>;

type MigrationCall = {
  runId: string;
  /** Started by the service, not by a user: only for a run that nobody does. */
  recovering: boolean;
};

function getRequiredRunId(payload: unknown = {}): string {
  const value = getWorkerPayload(payload).runId;
  const runId = typeof value === "string" ? value.trim() : "";
  if (!runId) throw new Error("Missing required runId");
  return runId;
}

function createLogic(): Effect.Effect<MigrationLogic, unknown> {
  return Effect.gen(function* () {
    // Both modules load the save pipeline. A cold worker must accept the
    // request before that work consumes the caller's timeout.
    const [
      { createMemexV1MigrationWorker },
      { getRequiredEnv, pdfSourceStorageBucket },
    ] = yield* Effect.tryPromise({
      try: () =>
        Promise.all([
          import("../../../core/live/create-memex-v1-migration-worker.js"),
          import("../dependencies.js"),
        ]),
      catch: (error) => error,
    });
    return yield* Effect.try({
      try: () => {
        getRequiredEnv("MEMEX_API_URL");
        getRequiredEnv("MEMEX_SERVICE_ROLE_KEY");
        return createMemexV1MigrationWorker({
          pdfSourceStorageBucket,
          serviceAccountJson: getRequiredEnv(
            "V1_FIREBASE_SERVICE_ACCOUNT_JSON",
          ),
          v1FirebaseApiKey: getRequiredEnv("V1_FIREBASE_API_KEY"),
          v1PdfStorageWorkerUrl: getRequiredEnv("V1_PDF_STORAGE_WORKER_URL"),
        });
      },
      catch: (error) => error,
    });
  });
}

export function createUserDataMigrationRunner({
  consoleLike,
  createMigrationLogic = createLogic,
  recovery,
  reportError,
  workOwnership,
}: {
  consoleLike?: Pick<Console, "log" | "error">;
  createMigrationLogic?: () => Effect.Effect<MigrationLogic, unknown>;
  recovery: Pick<MemexV1MigrationRecoveryLogic, "findRunsToResume">;
  reportError: (error: unknown) => void;
  workOwnership: WorkOwnershipServiceInterface;
}) {
  const logger = createRunnerLogger(consoleLike);
  const ownershipKey = (runId: string) => `${RUNNER_NAME}:${runId}`;

  const imports = createDirectWork<MigrationCall, void>({
    runnerName: RUNNER_NAME,
    concurrency: MAX_CONCURRENT_MIGRATION_RUNS,
    keyOf: ({ runId }) => runId,
    run: ({ runId, recovering }) => {
      const work = Effect.gen(function* () {
        const logic = yield* createMigrationLogic();
        const outcome = yield* logic.importRun(runId, { recovering });
        logger.info("[user-data-migration-runner] run ended", {
          runId,
          recovering,
          outcome,
        });
      });
      const key = ownershipKey(runId);
      if (!recovering) return workOwnership.hold(key, work);
      return workOwnership.waitUntilFree(key).pipe(
        Effect.andThen(workOwnership.runIfFree(key, work)),
        Effect.map(({ acquired }) => {
          if (!acquired)
            logger.info("[user-data-migration-runner] run is already owned", {
              runId,
            });
        }),
      );
    },
  });

  function submit(call: MigrationCall): void {
    void imports.submit(call).catch((error: unknown) => {
      // The next service start resumes an interrupted run.
      if (
        error instanceof WorkerStoppingError ||
        error instanceof RequestCancelledError
      )
        return;
      logger.error("[user-data-migration-runner] run failed", {
        runId: call.runId,
        error,
      });
      reportError(error);
    });
  }

  /** Keeps an admin operation away from a run that is still being imported. */
  function operate<Result>(
    payload: unknown,
    operation: (logic: MigrationLogic, runId: string) => Promise<Result>,
  ): Promise<Result> {
    return runBoundaryEffect(
      Effect.gen(function* () {
        const runId = yield* Effect.try({
          try: () => getRequiredRunId(payload),
          catch: (error) => error,
        });
        const outcome = yield* workOwnership.runIfFree(
          ownershipKey(runId),
          Effect.gen(function* () {
            const logic = yield* createMigrationLogic();
            return yield* Effect.tryPromise({
              try: () => operation(logic, runId),
              catch: (error) => error,
            });
          }),
        );
        if (outcome.acquired) return outcome.result;
        return yield* Effect.fail(
          new Error(
            `Migration ${runId} is still being processed. Pause it and try again when it has stopped.`,
          ),
        );
      }),
    );
  }

  return {
    /** Resumes the runs that the last stop interrupted, once per process. */
    async start() {
      try {
        const runIds = await runBoundaryEffect(recovery.findRunsToResume());
        for (const runId of runIds) submit({ runId, recovering: true });
      } catch (error) {
        logger.error("[user-data-migration-runner] recovery failed", { error });
        reportError(error);
      }
    },
    stop: () => imports.stop(),
    startRun(runId: string) {
      submit({ runId, recovering: false });
    },
    async retryFailedContent(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      const contentTypes = Array.isArray(payload.contentTypes)
        ? payload.contentTypes.filter(
            (contentType): contentType is string =>
              typeof contentType === "string",
          )
        : undefined;
      return operate(payload, (logic, runId) =>
        logic.retryFailedContentItems(runId, { contentTypes }),
      );
    },
    async repairAnnotationImages(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      return operate(payload, (logic, runId) =>
        logic.repairImportedAnnotations(runId, {
          imagesOnly: payload.imagesOnly !== false,
        }),
      );
    },
    async repairMissingAnnotationParents(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      const parentContentIds = payload.parentContentIds;
      if (
        parentContentIds !== undefined &&
        (!Array.isArray(parentContentIds) ||
          parentContentIds.length === 0 ||
          parentContentIds.some(
            (contentId) => typeof contentId !== "string" || !contentId.trim(),
          ))
      ) {
        throw new Error(
          "Parent content selection must be a non-empty ID array",
        );
      }
      return operate(payload, (logic, runId) =>
        logic.repairMissingAnnotationParents(runId, {
          dryRun: payload.dryRun !== false,
          expectedPlanHash:
            typeof payload.expectedPlanHash === "string"
              ? payload.expectedPlanHash
              : undefined,
          parentContentIds: Array.isArray(parentContentIds)
            ? parentContentIds.filter(
                (id): id is string => typeof id === "string",
              )
            : undefined,
        }),
      );
    },
    async runFocusedPendingContent(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      return operate(payload, (logic, runId) =>
        logic.runFocusedPendingContentItems(
          runId,
          parsePositiveInteger(payload.limit, 300),
          {
            excludeAttemptedSince:
              typeof payload.excludeAttemptedSince === "string"
                ? payload.excludeAttemptedSince
                : undefined,
            includePreviouslyFailed: payload.includePreviouslyFailed !== false,
          },
        ),
      );
    },
    async migrateStoredPdfs(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      return operate(payload, (logic, runId) =>
        logic.migrateStoredPdfContent(runId, {
          dryRun: payload.dryRun === true,
        }),
      );
    },
  };
}
