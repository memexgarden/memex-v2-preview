import { backendLogger } from "../../../core/live/backend-logger";
import { Client as PgClient } from "pg";
import { PostgresNamedEntityIndexingService } from "../../../named-entities/services/postgres-named-entity-indexing-service";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { createNamedEntityIndexingWorkflow } from "../../../core/live/workflows";
import type { BackendDatabaseClient } from "../../../core/database/database";
import {
  createWorkerFunctionDeps,
  createWorkerDatabaseClient,
  getWorkerDatabaseUrl,
  getOptionalEnv,
} from "../dependencies";
import type { BackgroundWorkerActivityReporter } from "../../types";
import {
  createClaimedJobTracker,
  createWorkerScope,
  type WorkerScope,
} from "../worker-scopes";

type QueueDrainState<Result> = {
  inFlight: Promise<Result> | null;
  requestedWhileRunning: boolean;
};

function createFunctionDeps({
  db,
}: {
  db: BackendDatabaseClient;
}): FunctionHandlerDeps {
  return createWorkerFunctionDeps({
    db,
    requestUrl: "http://localhost/background-workers/named-entity-indexing",
  });
}

export function createNamedEntityIndexingRunner({
  activity,
  db = createWorkerDatabaseClient(),
}: {
  activity?: BackgroundWorkerActivityReporter;
  db?: BackendDatabaseClient;
} = {}) {
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let stopping = false;
  type IndexingWorkflow = ReturnType<typeof createNamedEntityIndexingWorkflow>;
  const extractionDrainState: QueueDrainState<
    Awaited<ReturnType<IndexingWorkflow["drainExtractionJobs"]>>
  > = {
    inFlight: null,
    requestedWhileRunning: false,
  };
  const resolutionDrainState: QueueDrainState<
    Awaited<ReturnType<IndexingWorkflow["drainResolutionJobs"]>>
  > = {
    inFlight: null,
    requestedWhileRunning: false,
  };

  const namedEntityIndexingLogic = createNamedEntityIndexingWorkflow(
    createFunctionDeps({ db }),
  );
  const extractionJobLimit = Number.parseInt(
    process.env.NAMED_ENTITY_EXTRACTION_JOB_LIMIT ?? "10",
    10,
  );
  const extractionBatchConcurrency = Number.parseInt(
    process.env.NAMED_ENTITY_EXTRACTION_BATCH_CONCURRENCY ?? "20",
    10,
  );
  const extractionNotifyChannel =
    getOptionalEnv("NAMED_ENTITY_EXTRACTION_NOTIFY_CHANNEL") ||
    "named_entity_extraction_jobs";
  const resolutionNotifyChannel =
    getOptionalEnv("NAMED_ENTITY_RESOLUTION_NOTIFY_CHANNEL") ||
    "named_entity_resolution_jobs";
  const listenEnabled =
    getOptionalEnv("NAMED_ENTITY_INDEXING_LISTEN_ENABLED") !== "false";
  const fallbackSweepMs = Number.parseInt(
    process.env.NAMED_ENTITY_INDEXING_FALLBACK_SWEEP_MS ??
      process.env.NAMED_ENTITY_INDEXING_POLL_MS ??
      "60000",
    10,
  );
  const listenConnectionString =
    getOptionalEnv("NAMED_ENTITY_INDEXING_LISTEN_DATABASE_URL") ||
    getWorkerDatabaseUrl();
  const notificationService = new PostgresNamedEntityIndexingService({
    createClient: (config) => new PgClient(config),
    connectionString: listenConnectionString,
  });

  const drainExtractionOnce = async () =>
    namedEntityIndexingLogic.drainExtractionJobs({
      limit: Math.max(1, extractionJobLimit),
      batchConcurrency: Math.max(1, extractionBatchConcurrency),
    });

  const drainResolutionOnce = async () =>
    namedEntityIndexingLogic.drainResolutionJobs();

  const drainQueue = async <Result>({
    queueName,
    reason,
    state,
    runOnce,
    didWorkResult,
  }: {
    queueName: string;
    reason: string;
    state: QueueDrainState<Result>;
    runOnce: () => Promise<Result>;
    didWorkResult: (result: Result) => boolean;
  }): Promise<Result> => {
    if (state.inFlight) {
      if (!stopping) {
        state.requestedWhileRunning = true;
      }
      backendLogger.info(
        "[named-entity-indexing-runner] drain skipped (already running)",
        { queueName, reason },
      );
      return state.inFlight;
    }

    const startedAt = Date.now();
    const finishCheck = activity?.beginWorkCheck(
      `named-entity-indexing:${queueName}`,
    );
    let didWork = false;
    state.inFlight = activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        const shouldDrainAgain = state.requestedWhileRunning && !stopping;
        state.requestedWhileRunning = false;
        state.inFlight = null;
        finishCheck?.({
          didWork,
          hasPendingWork: shouldDrainAgain,
        });
        if (shouldDrainAgain) {
          backendLogger.info(
            "[named-entity-indexing-runner] queued drain starting",
            { queueName },
          );
          void drainQueue({
            queueName,
            reason: "queued-after-active-drain",
            state,
            runOnce,
            didWorkResult,
          }).catch((error) => {
            backendLogger.error(
              "[named-entity-indexing-runner] queued drain failed",
              { queueName, error },
            );
          });
        }
      });
      try {
        backendLogger.info("[named-entity-indexing-runner] drain started", {
          queueName,
          reason,
        });
        const result = await runOnce();
        didWork = didWorkResult(result);
        backendLogger.info("[named-entity-indexing-runner] drain completed", {
          queueName,
          reason,
          durationMs: Date.now() - startedAt,
          result,
        });
        return result;
      } catch (error) {
        backendLogger.error("[named-entity-indexing-runner] drain failed", {
          queueName,
          reason,
          durationMs: Date.now() - startedAt,
          error,
        });
        throw error;
      }
    });
    state.inFlight.catch(() => {
      // Timer/listener drains should not crash the long-lived process.
    });
    return state.inFlight;
  };

  const drainExtraction = ({ reason }: { reason: string }) =>
    drainQueue({
      queueName: "extraction",
      reason,
      state: extractionDrainState,
      runOnce: drainExtractionOnce,
      didWorkResult: (result) =>
        result.claimed > 0 || result.completed > 0 || result.failed > 0,
    });

  const drainResolution = ({ reason }: { reason: string }) =>
    drainQueue({
      queueName: "resolution",
      reason,
      state: resolutionDrainState,
      runOnce: drainResolutionOnce,
      didWorkResult: (result) =>
        result.claimed > 0 || result.completed > 0 || result.failed > 0,
    });

  const scheduleExtractionDrain = ({ reason }: { reason: string }) => {
    if (stopping) {
      return;
    }
    void drainExtraction({ reason }).catch((error) => {
      backendLogger.error(
        "[named-entity-indexing-runner] background extraction drain failed",
        { reason, error },
      );
    });
  };

  const scheduleResolutionDrain = ({ reason }: { reason: string }) => {
    if (stopping) {
      return;
    }
    void drainResolution({ reason }).catch((error) => {
      backendLogger.error(
        "[named-entity-indexing-runner] background resolution drain failed",
        { reason, error },
      );
    });
  };

  const scheduleAllDrains = ({ reason }: { reason: string }) => {
    scheduleExtractionDrain({ reason });
    scheduleResolutionDrain({ reason });
  };

  const startFallbackSweep = (scope: WorkerScope) => {
    if (!Number.isFinite(fallbackSweepMs) || fallbackSweepMs <= 0) {
      return;
    }
    scope.registerInterval({
      delayMs: fallbackSweepMs,
      callback: () => {
        scheduleAllDrains({ reason: "fallback-timer" });
      },
    });
    backendLogger.info(
      "[named-entity-indexing-runner] fallback sweep enabled",
      { intervalMs: fallbackSweepMs },
    );
  };

  const startListenClient = async ({
    scope,
    channel,
    applicationName,
    onNotification,
  }: {
    scope: WorkerScope;
    channel: string;
    applicationName: string;
    onNotification: () => void;
  }) => {
    await notificationService.subscribe({
      channel,
      applicationName,
      onError: (error) => {
        backendLogger.error(
          "[named-entity-indexing-runner] listen client error",
          { channel, error },
        );
      },
      onEnd: () => {
        if (!scope.isStopping) {
          backendLogger.warn(
            "[named-entity-indexing-runner] listen client ended",
            { channel },
          );
        }
      },
      onNotification: (event) => {
        if (scope.isStopping) {
          return;
        }
        backendLogger.info("[named-entity-indexing-runner] notify received", {
          channel: event.channel,
          jobId: event.payload?.trim(),
        });
        onNotification();
      },
    });
    backendLogger.info("[named-entity-indexing-runner] LISTEN subscribed", {
      channel,
    });
  };

  const startListen = async (scope: WorkerScope) => {
    if (!listenEnabled) {
      backendLogger.info(
        "[named-entity-indexing-runner] LISTEN/NOTIFY disabled by env",
      );
      return;
    }

    try {
      await startListenClient({
        scope,
        channel: extractionNotifyChannel,
        applicationName: "memex-named-entity-extraction-listener",
        onNotification: () => scheduleExtractionDrain({ reason: "notify" }),
      });
      if (scope.isStopping) {
        await closeListenClients();
        return;
      }
      await startListenClient({
        scope,
        channel: resolutionNotifyChannel,
        applicationName: "memex-named-entity-resolution-listener",
        onNotification: () => scheduleResolutionDrain({ reason: "notify" }),
      });
      if (scope.isStopping) {
        await closeListenClients();
      }
    } catch (error) {
      if (!scope.isStopping) {
        backendLogger.error(
          "[named-entity-indexing-runner] failed to start LISTEN/NOTIFY; falling back to timer-only sweeps",
          { error },
        );
      }
      await closeListenClients();
    }
  };

  const closeListenClients = async () => {
    const errors = await notificationService.closeAll();
    for (const error of errors) {
      backendLogger.error(
        "[named-entity-indexing-runner] failed to close listen client",
        { error },
      );
    }
  };

  return {
    async start() {
      if (runnerScope && !runnerScope.isStopping) {
        return;
      }
      stopping = false;
      const scope = createWorkerScope();
      runnerScope = scope;
      await scope.registerFinalizer(() => activeJobs.drain());
      await scope.registerFinalizer(closeListenClients);
      startFallbackSweep(scope);
      await startListen(scope);
      if (!scope.isStopping) {
        scheduleAllDrains({ reason: "startup" });
      }
    },
    async stop() {
      stopping = true;
      extractionDrainState.requestedWhileRunning = false;
      resolutionDrainState.requestedWhileRunning = false;
      const scope = runnerScope;
      runnerScope = null;
      if (scope) {
        await scope.close();
      } else {
        await closeListenClients();
        await activeJobs.drain();
      }
    },
    async run() {
      const [extraction, resolution] = await Promise.all([
        drainExtraction({ reason: "direct" }),
        drainResolution({ reason: "direct" }),
      ]);
      return { extraction, resolution };
    },
  };
}
