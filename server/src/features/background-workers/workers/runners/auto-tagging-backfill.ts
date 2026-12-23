import { createRunnerLogger } from "../../utils/runner-logger";
import { sweepAutoTaggingBackfill } from "../../../auto-tagging/utils/backfill";
import { Client as PgClient } from "pg";
import {
  retryConnectionFailedAutoTagging,
  retryConnectionFailedAutoTaggingAfterReconnect,
} from "../../../auto-tagging/utils/connection-retry";
import { PostgresNamedEntityIndexingService } from "../../../named-entities/services/postgres-named-entity-indexing-service";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { captureBackendSentryException } from "../../../core/errors/process-error-handler";
import {
  createWorkerFunctionDeps,
  createWorkerDatabaseClient,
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

const DEFAULT_SWEEP_INTERVAL_MS = 30_000;
const MIN_SWEEP_INTERVAL_MS = 1_000;
const DEFAULT_CLAIM_BATCH_SIZE = 200;
const DEFAULT_REFILL_BATCH_SIZE = 100;
const DEFAULT_CONCURRENCY = 100;
const DEFAULT_STALE_AFTER_MINUTES = 20;
/** Emitted by the `ai_runtime_connections` triggers with the user id. */
const CONNECTION_CONNECTED_CHANNEL = "ai_runtime_connection_connected";
const LISTEN_RECONNECT_DELAY_MS = 5_000;
const USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createFunctionDeps(): FunctionHandlerDeps {
  return createWorkerFunctionDeps({
    db: createWorkerDatabaseClient(),
    requestUrl: "http://localhost/background-workers/auto-tagging-backfill",
  });
}

function buildSweepInput(payload: unknown = {}) {
  const safePayload = getWorkerPayload(payload);

  return {
    claimBatchSize: parsePositiveInteger(
      safePayload.claimBatchSize ?? safePayload.batchSize,
      parsePositiveInteger(
        process.env.AUTO_TAGGING_BACKFILL_CLAIM_BATCH_SIZE ??
          process.env.AUTO_TAGGING_BACKFILL_BATCH_SIZE,
        DEFAULT_CLAIM_BATCH_SIZE,
      ),
    ),
    refillBatchSize: parsePositiveInteger(
      safePayload.refillBatchSize,
      parsePositiveInteger(
        process.env.AUTO_TAGGING_BACKFILL_REFILL_BATCH_SIZE,
        DEFAULT_REFILL_BATCH_SIZE,
      ),
    ),
    concurrency: parsePositiveInteger(
      safePayload.concurrency,
      parsePositiveInteger(
        process.env.AUTO_TAGGING_BACKFILL_CONCURRENCY,
        DEFAULT_CONCURRENCY,
      ),
    ),
    staleAfterMinutes: parsePositiveInteger(
      safePayload.staleAfterMinutes,
      parsePositiveInteger(
        process.env.AUTO_TAGGING_BACKFILL_STALE_AFTER_MINUTES,
        DEFAULT_STALE_AFTER_MINUTES,
      ),
    ),
  };
}

function getOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

/**
 * A manual run with `connectionRetry` retries the auto-tagging that failed for
 * want of a connected account: for `userId` only, or for every user with a
 * connected account (connected since `connectedSince`, when given).
 */
function buildConnectionRetryInput(payload: unknown) {
  const safePayload = getWorkerPayload(payload);
  if (safePayload.connectionRetry == null) {
    return null;
  }
  const retryPayload = getWorkerPayload(safePayload.connectionRetry);
  return {
    connectedSince: getOptionalString(retryPayload.connectedSince),
    userId: getOptionalString(retryPayload.userId),
    failedSince: getOptionalString(retryPayload.failedSince),
    dryRun: retryPayload.dryRun === true,
  };
}

function createNotificationService() {
  return new PostgresNamedEntityIndexingService({
    createClient: (config) => new PgClient(config),
    connectionString:
      process.env.AUTO_TAGGING_BACKFILL_LISTEN_DATABASE_URL?.trim() ||
      getWorkerDatabaseUrl(),
  });
}

function getSweepIntervalMs() {
  return parsePositiveInteger(
    process.env.AUTO_TAGGING_BACKFILL_SWEEP_INTERVAL_MS,
    DEFAULT_SWEEP_INTERVAL_MS,
    MIN_SWEEP_INTERVAL_MS,
  );
}

export function createAutoTaggingBackfillRunner({
  activity,
  clearIntervalFn = clearInterval,
  consoleLike,
  createDeps = createFunctionDeps,
  setIntervalFn = setInterval,
  sweepFn = sweepAutoTaggingBackfill,
  connectionRetryFn = retryConnectionFailedAutoTaggingAfterReconnect,
  userConnectionRetryFn = retryConnectionFailedAutoTagging,
  notificationService = createNotificationService(),
}: {
  activity?: BackgroundWorkerActivityReporter;
  clearIntervalFn?: typeof clearInterval;
  consoleLike?: Pick<Console, "log" | "error">;
  createDeps?: () => FunctionHandlerDeps;
  setIntervalFn?: typeof setInterval;
  sweepFn?: typeof sweepAutoTaggingBackfill;
  connectionRetryFn?: typeof retryConnectionFailedAutoTaggingAfterReconnect;
  userConnectionRetryFn?: typeof retryConnectionFailedAutoTagging;
  notificationService?: Pick<
    PostgresNamedEntityIndexingService,
    "subscribe" | "closeAll"
  >;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let cancelListenReconnect: (() => void) | null = null;
  let stopping = false;
  /** Users whose retry is running; `true` when another notification arrived meanwhile. */
  const userRetries = new Map<string, boolean>();
  let activeSweepPromise: Promise<
    { ok: true } & Awaited<ReturnType<typeof sweepAutoTaggingBackfill>> & {
        connectionRetry?: Awaited<
          ReturnType<typeof retryConnectionFailedAutoTaggingAfterReconnect>
        >;
      }
  > | null = null;

  async function closeListenClients(): Promise<void> {
    for (const error of await notificationService.closeAll()) {
      logger.error(
        "[auto-tagging-backfill-runner] failed to close listen client",
        { error },
      );
    }
  }

  /** Runs a manual `connectionRetry` request across users. */
  async function runManualConnectionRetry(
    input: NonNullable<ReturnType<typeof buildConnectionRetryInput>>,
    deps: FunctionHandlerDeps,
  ) {
    const result = await connectionRetryFn(input, deps);
    logger.info("[auto-tagging-backfill-runner] connection retry", {
      dryRun: input.dryRun,
      users: result.users
        .filter((user) => user.retryContentEntityIds.length > 0)
        .map((user) => ({
          userId: user.userId,
          items: user.retryContentEntityIds.length,
          queued: user.queuedCount,
          updated: user.updatedCount,
        })),
    });
    return result;
  }

  /**
   * Once a user's account is connected again, queues the auto-tagging that
   * failed meanwhile and drains the queue. One retry per user at a time; a
   * notification during it runs it once more afterwards.
   */
  async function retryUserAfterReconnect(userId: string): Promise<void> {
    if (stopping) {
      return;
    }
    if (userRetries.has(userId)) {
      userRetries.set(userId, true);
      return;
    }
    userRetries.set(userId, false);
    await activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        userRetries.delete(userId);
      });
      do {
        userRetries.set(userId, false);
        try {
          const result = await userConnectionRetryFn({ userId }, createDeps());
          if (result.retryContentEntityIds.length > 0) {
            logger.info("[auto-tagging-backfill-runner] connection retry", {
              userId,
              items: result.retryContentEntityIds.length,
              queued: result.queuedCount,
              updated: result.updatedCount,
            });
          }
        } catch (error) {
          logger.error(
            "[auto-tagging-backfill-runner] connection retry failed",
            { userId, error },
          );
          await captureBackendSentryException(error, {
            context: "auto-tagging:connection-retry",
            extras: { userId },
          });
        }
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by stop() while awaiting
      } while (userRetries.get(userId) && !stopping);
    });
    if (!stopping) {
      // A running drain claims the new queue rows itself.
      await runSweep("notify").catch(() => {});
    }
  }

  async function startListen(scope: WorkerScope): Promise<void> {
    if (scope.isStopping) {
      return;
    }
    try {
      await notificationService.subscribe({
        channel: CONNECTION_CONNECTED_CHANNEL,
        applicationName: "memex-auto-tagging-connection-listener",
        onNotification: (notification) => {
          if (scope.isStopping) {
            return;
          }
          const userId = notification.payload?.trim() ?? "";
          if (!USER_ID_PATTERN.test(userId)) {
            logger.error(
              "[auto-tagging-backfill-runner] ignored notification with invalid user id",
              { channel: notification.channel },
            );
            return;
          }
          void retryUserAfterReconnect(userId).catch(() => {});
        },
        onError: (error) => {
          logger.error("[auto-tagging-backfill-runner] listen client error", {
            channel: CONNECTION_CONNECTED_CHANNEL,
            error,
          });
        },
        onEnd: () => {
          if (!scope.isStopping) {
            logger.error(
              "[auto-tagging-backfill-runner] listen client ended; reconnecting",
              { channel: CONNECTION_CONNECTED_CHANNEL },
            );
            scheduleListenReconnect(scope);
          }
        },
      });
      if (scope.isStopping) {
        await closeListenClients();
        return;
      }
      logger.info("[auto-tagging-backfill-runner] LISTEN subscribed", {
        channel: CONNECTION_CONNECTED_CHANNEL,
      });
    } catch (error) {
      if (scope.isStopping) {
        await closeListenClients();
        return;
      }
      logger.error(
        "[auto-tagging-backfill-runner] failed to start LISTEN; retrying",
        { channel: CONNECTION_CONNECTED_CHANNEL, error },
      );
      await captureBackendSentryException(error, {
        context: "auto-tagging:connection-retry-listen",
      });
      scheduleListenReconnect(scope);
    }
  }

  function scheduleListenReconnect(scope: WorkerScope): void {
    if (scope.isStopping || cancelListenReconnect) {
      return;
    }
    cancelListenReconnect = scope.registerTimeout({
      delayMs: LISTEN_RECONNECT_DELAY_MS,
      callback: () => {
        cancelListenReconnect = null;
        void startListen(scope);
      },
    });
  }

  async function runSweep(reason: string, payload: unknown = {}) {
    if (stopping && reason !== "manual") {
      return {
        ok: true,
        skipped: true,
        reason: "stopping",
      };
    }
    if (activeSweepPromise) {
      return {
        ok: true,
        skipped: true,
        reason: "already-running",
      };
    }

    const input = buildSweepInput(payload);
    const finishCheck = activity?.beginWorkCheck("auto-tagging-backfill");
    let didWork = false;
    activeSweepPromise = activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        activeSweepPromise = null;
        finishCheck?.({ didWork, hasPendingWork: false });
      });
      try {
        const deps = createDeps();
        const connectionRetryInput = buildConnectionRetryInput(payload);
        const connectionRetry = connectionRetryInput
          ? await runManualConnectionRetry(connectionRetryInput, deps)
          : undefined;
        if (connectionRetryInput?.dryRun) {
          return {
            ok: true as const,
            success: true,
            claimed: 0,
            completed: 0,
            failed: 0,
            connectionRetry,
          };
        }
        const result = await sweepFn(input, deps);
        if (result.claimed > 0 || result.completed > 0 || result.failed > 0) {
          didWork = true;
        }
        if (result.claimed > 0 || result.failed > 0) {
          logger.info("[auto-tagging-backfill-runner] sweep completed", {
            reason,
            claimed: result.claimed,
            completed: result.completed,
            failed: result.failed,
          });
        }
        return {
          ok: true as const,
          ...result,
          connectionRetry,
        };
      } catch (error) {
        logger.error("[auto-tagging-backfill-runner] sweep failed", {
          reason,
          error,
        });
        throw error;
      }
    });

    return activeSweepPromise;
  }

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
      scope.registerSyncFinalizer(() => {
        cancelListenReconnect = null;
      });
      scope.registerInterval({
        delayMs: getSweepIntervalMs(),
        callback: () => {
          void runSweep("interval").catch(() => {});
        },
        setIntervalFn,
        clearIntervalFn,
      });

      void runSweep("startup").catch(() => {});
      await startListen(scope);
    },
    async stop() {
      stopping = true;
      const scope = runnerScope;
      runnerScope = null;
      if (scope) {
        await scope.close();
      } else {
        await closeListenClients();
        await activeJobs.drain();
      }
    },
    async run(payload: unknown = {}) {
      return runSweep("manual", payload);
    },
  };
}
