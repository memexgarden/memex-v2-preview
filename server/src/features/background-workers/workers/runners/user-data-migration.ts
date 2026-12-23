import { Effect } from "effect";
import { createRunnerLogger } from "../../utils/runner-logger";
import type { MemexV1MigrationWorkerService } from "../../../memex-v1-migration/utils/memex-v1-migration-worker-service";
import { getWorkerPayload, parsePositiveInteger } from "../../types";
import {
  createClaimedJobTracker,
  createWorkerScope,
  type WorkerScope,
} from "../worker-scopes";

const DEFAULT_IDLE_INTERVAL_MS = 5_000;
const MIN_IDLE_INTERVAL_MS = 1_000;
const DEFAULT_BATCH_SIZE = 1;
const ON_DEMAND_IDLE_MS = 2 * 60_000;
// The worker's retry backoff can defer a failed run for up to 15 minutes.
const ON_DEMAND_RETRY_IDLE_MS = 16 * 60_000;

function buildRunInput(payload: unknown = {}) {
  const safePayload = getWorkerPayload(payload);
  return parsePositiveInteger(
    safePayload.batchSize ?? process.env.USER_DATA_MIGRATION_BATCH_SIZE,
    DEFAULT_BATCH_SIZE,
  );
}

function getRequiredRunId(payload: unknown = {}): string {
  const value = getWorkerPayload(payload).runId;
  const runId = typeof value === "string" ? value.trim() : "";
  if (!runId) throw new Error("Missing required runId");
  return runId;
}

function getIdleIntervalMs() {
  return parsePositiveInteger(
    process.env.USER_DATA_MIGRATION_IDLE_INTERVAL_MS,
    DEFAULT_IDLE_INTERVAL_MS,
    MIN_IDLE_INTERVAL_MS,
  );
}

function createLogicEffect() {
  return Effect.gen(function* () {
    // Both modules load the save pipeline. A cold worker must accept the
    // wake request before that work consumes the caller's timeout.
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

// The runner methods are the worker's Promise boundary.
function createLogic() {
  return Effect.runPromise(createLogicEffect());
}

export function createUserDataMigrationRunner({
  consoleLike,
  createMigrationLogic: suppliedFactory,
  waitFn,
  reportSweepError,
}: {
  consoleLike?: Pick<Console, "log" | "error">;
  createMigrationLogic?: () => Pick<
    MemexV1MigrationWorkerService,
    | "runBatch"
    | "retryFailedContentItems"
    | "repairImportedAnnotations"
    | "repairMissingAnnotationParents"
    | "runFocusedPendingContentItems"
    | "migrateStoredPdfContent"
  >;
  waitFn?: (delayMs: number) => Promise<void>;
  reportSweepError?: (error: unknown) => void;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const createMigrationLogic = suppliedFactory ?? createLogic;
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let stopping = false;
  let lastWakeAt = 0;
  let loopPromise: Promise<void> | null = null;
  let activeSweepPromise: Promise<
    { ok: true } & Awaited<
      ReturnType<MemexV1MigrationWorkerService["runBatch"]>
    >
  > | null = null;

  async function runSweep(reason: string, payload: unknown = {}) {
    if (activeSweepPromise) {
      return {
        ok: true,
        skipped: true,
        reason: "already-running",
        claimed: 0,
        advanced: 0,
        failed: 0,
      };
    }

    activeSweepPromise = activeJobs.run((job) =>
      Effect.gen(function* () {
        job.addFinalizer(() => {
          activeSweepPromise = null;
        });
        const logic = suppliedFactory
          ? yield* Effect.try({
              try: () => suppliedFactory(),
              catch: (error) => error,
            })
          : yield* createLogicEffect();
        const result = yield* Effect.tryPromise({
          try: () => logic.runBatch(buildRunInput(payload)),
          catch: (error) => error,
        });
        if (result.claimed > 0 || result.failed > 0) {
          logger.info("[user-data-migration-runner] sweep completed", {
            reason,
            claimed: result.claimed,
            advanced: result.advanced,
            failed: result.failed,
          });
        }
        return { ok: true as const, ...result };
      }),
    );

    return activeSweepPromise;
  }

  async function waitBeforeNextSweep(scope: WorkerScope): Promise<void> {
    const delayMs = getIdleIntervalMs();
    if (waitFn) {
      await waitFn(delayMs);
      return;
    }
    await scope.sleepInterruptible(delayMs);
  }

  async function runLoop(untilIdle: boolean, scope: WorkerScope) {
    let lastClaimAt = performance.now();
    let retryUntil = 0;
    let reportedSweepError = false;
    const isWithinWindow = () =>
      !untilIdle ||
      performance.now() <
        Math.max(
          Math.max(lastClaimAt, lastWakeAt) + ON_DEMAND_IDLE_MS,
          retryUntil,
        );
    // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by stop() while awaiting
    while (!stopping && !scope.isStopping && isWithinWindow()) {
      try {
        const result = await runSweep("continuous");
        if (stopping || scope.isStopping) {
          break;
        }
        if (result.claimed > 0) lastClaimAt = performance.now();
        if (result.failed > 0)
          retryUntil = performance.now() + ON_DEMAND_RETRY_IDLE_MS;
        if (result.claimed === 0 || result.failed > 0) {
          await waitBeforeNextSweep(scope);
        }
      } catch (error) {
        if (!stopping && !scope.isStopping) {
          if (!reportedSweepError) {
            reportSweepError?.(error);
            reportedSweepError = true;
          }
          logger.error("[user-data-migration-runner] sweep failed", {
            error,
          });
          await waitBeforeNextSweep(scope);
        }
      }
    }
  }

  return {
    async start({ untilIdle = false } = {}) {
      lastWakeAt = performance.now();
      if (loopPromise) {
        return;
      }
      stopping = false;
      const scope = createWorkerScope();
      runnerScope = scope;
      await scope.registerFinalizer(() => activeJobs.drain());
      loopPromise = runLoop(untilIdle, scope).finally(() => {
        loopPromise = null;
      });
    },
    async stop() {
      stopping = true;
      const scope = runnerScope;
      runnerScope = null;
      if (scope) {
        await scope.close();
      }
      await loopPromise;
      await activeJobs.drain();
    },
    async run(payload: unknown = {}) {
      return runSweep("manual", payload);
    },
    async retryFailedContent(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      const contentTypes = Array.isArray(payload.contentTypes)
        ? payload.contentTypes.filter(
            (contentType): contentType is string =>
              typeof contentType === "string",
          )
        : undefined;
      const logic = await createMigrationLogic();
      return logic.retryFailedContentItems(getRequiredRunId(payload), {
        contentTypes,
      });
    },
    async repairAnnotationImages(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      const logic = await createMigrationLogic();
      return logic.repairImportedAnnotations(getRequiredRunId(payload), {
        imagesOnly: payload.imagesOnly !== false,
      });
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
      const logic = await createMigrationLogic();
      return logic.repairMissingAnnotationParents(getRequiredRunId(payload), {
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
      });
    },
    async runFocusedPendingContent(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      const logic = await createMigrationLogic();
      return logic.runFocusedPendingContentItems(
        getRequiredRunId(payload),
        parsePositiveInteger(payload.limit, 300),
        {
          excludeAttemptedSince:
            typeof payload.excludeAttemptedSince === "string"
              ? payload.excludeAttemptedSince
              : undefined,
          includePreviouslyFailed: payload.includePreviouslyFailed !== false,
        },
      );
    },
    async migrateStoredPdfs(rawPayload: unknown = {}) {
      const payload = getWorkerPayload(rawPayload);
      const logic = await createMigrationLogic();
      return logic.migrateStoredPdfContent(getRequiredRunId(payload), {
        dryRun: payload.dryRun === true,
      });
    },
  };
}
