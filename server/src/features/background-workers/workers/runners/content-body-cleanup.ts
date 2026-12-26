import { Effect, Schedule } from "effect";
import { Client as PgClient } from "pg";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { createRunnerLogger } from "../../utils/runner-logger";
import {
  ContentBodyCleanupLogic,
  type ContentBodyCleanupPassResult,
} from "../../../content-bodies/logic/content-body-cleanup-logic";
import type { BackendSentryServiceInterface } from "../../../error-handling/types";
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

const RUN_INTERVAL = "60 minutes";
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

/**
 * Removes content-body objects that no metadata references any more: once when
 * the workers start, then every hour while they are up. It never reports work
 * to the idle controller, because then the hourly run could keep an instance
 * awake for ever. A sleeping instance cleans up at its next start.
 */
export function createContentBodyCleanupRunner({
  activity,
  consoleLike,
  createDependencies = createCleanupDependencies,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "error">;
  createDependencies?: () => {
    sentry: Pick<BackendSentryServiceInterface, "captureException">;
    logic: Pick<ContentBodyCleanupLogic, "removeDueBodies">;
  };
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const { logic, sentry } = createDependencies();
  let lifetime: AbortController | null = null;
  let schedule: Promise<void> | null = null;
  let activeRun: Promise<ContentBodyCleanupPassResult> | null = null;

  async function removeDueBodies(payload: unknown) {
    const finishCheck = activity?.beginWorkCheck("content-body-cleanup");
    try {
      const result = await runBoundaryEffect(
        logic.removeDueBodies({ batchSize: getBatchSize(payload) }),
        { signal: lifetime?.signal },
      );
      if (result.removed > 0 || result.failed > 0)
        logger.info("[content-body-cleanup-runner] run completed", {
          ...result,
        });
      return result;
    } finally {
      finishCheck?.();
    }
  }

  function run(payload: unknown = {}) {
    activeRun ??= removeDueBodies(payload).finally(() => {
      activeRun = null;
    });
    return activeRun;
  }

  const scheduledRun = Effect.tryPromise({
    try: () => run(),
    catch: (error) => error,
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (lifetime?.signal.aborted) return;
        logger.error("[content-body-cleanup-runner] run failed", { error });
        sentry.captureException(error, {
          context: "background-workers.content-body-cleanup",
        });
      }),
    ),
  );

  return {
    async start() {
      if (lifetime) return;
      lifetime = new AbortController();
      schedule = runBoundaryEffect(
        scheduledRun.pipe(
          Effect.repeat(Schedule.spaced(RUN_INTERVAL)),
          Effect.asVoid,
        ),
        { signal: lifetime.signal },
      ).catch(() => {});
    },
    async stop() {
      lifetime?.abort();
      await Promise.allSettled([schedule, activeRun]);
    },
    run,
  };
}
