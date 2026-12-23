import { Client as PgClient } from "pg";
import { createRunnerLogger } from "../../utils/runner-logger";
import {
  ContentBodyCleanupLogic,
  type ContentBodyCleanupPassResult,
} from "../../../content-bodies/logic/content-body-cleanup-logic";
import { ContentBodyMaintenanceStorage } from "../../../content-bodies/storage/content-body-maintenance-storage";
import {
  createWorkerDatabaseClient,
  createWorkerFunctionDeps,
  getWorkerDatabaseUrl,
} from "../dependencies";
import {
  getWorkerPayload,
  parsePositiveInteger,
  type BackgroundWorkerActivityReporter,
} from "../../types";
import {
  createClaimedJobTracker,
  createWorkerScope,
  type WorkerScope,
} from "../worker-scopes";

const DEFAULT_SWEEP_INTERVAL_MS = 60_000;
const MIN_SWEEP_INTERVAL_MS = 1_000;
const DEFAULT_BATCH_SIZE = 100;

function createCleanupDependencies() {
  const deps = createWorkerFunctionDeps({
    db: createWorkerDatabaseClient(),
    requestUrl: "http://localhost/background-workers/content-body-cleanup",
  });
  const sentry = deps.services.backendSentry;
  const connectionString = getWorkerDatabaseUrl();
  return {
    sentry,
    logic: new ContentBodyCleanupLogic({
      contentBodies: deps.storage.contentBodies,
      maintenance: new ContentBodyMaintenanceStorage({
        createClient: () =>
          new PgClient({
            connectionString,
            application_name: "memex-content-body-cleanup",
          }),
      }),
      sentry,
    }),
  };
}

function getBatchSize(payload: unknown = {}) {
  return parsePositiveInteger(
    getWorkerPayload(payload).batchSize,
    parsePositiveInteger(
      process.env.CONTENT_BODY_CLEANUP_BATCH_SIZE,
      DEFAULT_BATCH_SIZE,
    ),
  );
}

function getSweepIntervalMs() {
  return parsePositiveInteger(
    process.env.CONTENT_BODY_CLEANUP_SWEEP_INTERVAL_MS,
    DEFAULT_SWEEP_INTERVAL_MS,
    MIN_SWEEP_INTERVAL_MS,
  );
}

/**
 * Removes content-body objects that no metadata references any more. Paths are
 * claimed per row from the deletion queue, so replicas can run side by side.
 */
export function createContentBodyCleanupRunner({
  activity,
  consoleLike,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "error">;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const { logic, sentry } = createCleanupDependencies();

  function reportError(error: unknown) {
    sentry.captureException(error, {
      context: "background-workers.content-body-cleanup",
    });
  }
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let activeSweep: Promise<ContentBodyCleanupPassResult> | null = null;

  async function runSweep(reason: string, payload: unknown) {
    const finishCheck = activity?.beginWorkCheck("content-body-cleanup");
    let didWork = false;
    return activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        finishCheck?.({ didWork, hasPendingWork: false });
      });
      const result = await logic.runPass({
        batchSize: getBatchSize(payload),
      });
      if (result.removed > 0 || result.failed > 0) {
        didWork = true;
        logger.info("[content-body-cleanup-runner] sweep completed", {
          reason,
          ...result,
        });
      }
      return result;
    });
  }

  function sweep(reason: string, payload: unknown = {}) {
    activeSweep ??= runSweep(reason, payload)
      .catch((error: unknown) => {
        logger.error("[content-body-cleanup-runner] sweep failed", {
          reason,
          error,
        });
        reportError(error);
        throw error;
      })
      .finally(() => {
        activeSweep = null;
      });
    return activeSweep;
  }

  return {
    async start() {
      if (runnerScope && !runnerScope.isStopping) return;
      const scope = createWorkerScope();
      runnerScope = scope;
      await scope.registerFinalizer(() => activeJobs.drain());
      scope.registerInterval({
        delayMs: getSweepIntervalMs(),
        callback: () => {
          void sweep("interval").catch(() => {});
        },
      });
      void sweep("startup").catch(() => {});
    },
    async stop() {
      const scope = runnerScope;
      runnerScope = null;
      if (scope) {
        await scope.close();
      } else {
        await activeJobs.drain();
      }
    },
    async run(payload: unknown = {}) {
      return sweep("manual", payload);
    },
  };
}
