import { Client as PgClient } from "pg";
import { PostgresNamedEntityIndexingService } from "../../../named-entities/services/postgres-named-entity-indexing-service";
import { createChatThreadIndexingQueueLogic } from "../../../core/live/create-indexing-runners";
import {
  createWorkerDatabaseClient,
  createWorkerFunctionDeps,
  getWorkerDatabaseUrl,
} from "../dependencies";
import type { BackgroundWorkerRunnerOptions } from "../../types";
import {
  createClaimedJobTracker,
  createWorkerScope,
  type WorkerScope,
} from "../worker-scopes";

// public.enqueue_chat_thread_indexing() notifies this channel when chat messages
// or chatThread titles are durably written, updated, or deleted.
const NOTIFY_CHANNEL = "memex_chat_thread_indexing";
const FALLBACK_SWEEP_MS = 60_000;
const BATCH_SIZE = 10;

export function createChatThreadIndexingRunner(
  options: BackgroundWorkerRunnerOptions = {},
) {
  const { activity } = options;
  const db = createWorkerDatabaseClient();
  const deps = createWorkerFunctionDeps({
    db,
    requestUrl: "http://localhost/background-workers/chat-thread-indexing",
  });
  const logic = createChatThreadIndexingQueueLogic(deps);
  const notifications = new PostgresNamedEntityIndexingService({
    createClient: (config) => new PgClient(config),
    connectionString: getWorkerDatabaseUrl(),
  });
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let activeDrain: Promise<void> | null = null;
  let drainRequested = false;
  let stopping = false;

  function reportError(message: string, error: unknown) {
    deps.services.logger.error(
      "[chat-thread-indexing-runner] operation failed",
      { context: message, error },
    );
    deps.services.backendSentry.captureException(error, {
      context: "background-workers.chat-thread-indexing",
      extras: { message },
    });
  }

  async function drain(reason: string) {
    const finishCheck = activity?.beginWorkCheck("chat-thread-indexing");
    let didWork = false;
    await activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        activeDrain = null;
        const shouldReschedule = drainRequested && !stopping;
        finishCheck?.({ didWork, hasPendingWork: shouldReschedule });
        if (shouldReschedule) {
          drainRequested = false;
          scheduleDrain("requested-while-running");
        }
      });
      try {
        const result = await logic.drain({ batchSize: BATCH_SIZE });
        if (result.claimed > 0) {
          didWork = true;
          deps.services.logger.info("[chat-thread-indexing-runner] drained", {
            reason,
            ...result,
          });
        }
      } catch (error) {
        reportError(`drain failed reason=${reason}`, error);
      }
    });
  }

  function scheduleDrain(reason: string) {
    if (stopping) {
      return;
    }
    if (activeDrain) {
      drainRequested = true;
      return;
    }
    activeDrain = drain(reason);
  }

  async function closeListenClients() {
    for (const error of await notifications.closeAll()) {
      reportError("failed to close listen client", error);
    }
  }

  async function startListen(scope: WorkerScope) {
    if (scope.isStopping) {
      return;
    }
    try {
      await notifications.subscribe({
        channel: NOTIFY_CHANNEL,
        applicationName: "memex-chat-thread-indexing-listener",
        onNotification: () => {
          if (!scope.isStopping) {
            scheduleDrain("notify");
          }
        },
        onError: (error) => reportError("listen client error", error),
        onEnd: () => {
          if (!scope.isStopping) {
            deps.services.logger.warn(
              "[chat-thread-indexing-runner] listen client ended",
              { channel: NOTIFY_CHANNEL },
            );
          }
        },
      });
      if (scope.isStopping) {
        await closeListenClients();
      }
    } catch (error) {
      if (!scope.isStopping) {
        reportError(
          "failed to start LISTEN; draining on the fallback timer only",
          error,
        );
      }
      await closeListenClients();
    }
  }

  return {
    async start() {
      if (runnerScope && !runnerScope.isStopping) return;
      stopping = false;
      const scope = createWorkerScope();
      runnerScope = scope;
      await scope.registerFinalizer(() => activeJobs.drain());
      await scope.registerFinalizer(closeListenClients);
      scope.registerInterval({
        delayMs: FALLBACK_SWEEP_MS,
        callback: () => scheduleDrain("fallback-timer"),
      });
      await startListen(scope);
      if (!scope.isStopping) {
        scheduleDrain("startup");
      }
    },
    async stop() {
      stopping = true;
      drainRequested = false;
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
      return activeJobs.runPromise(() =>
        logic.drain({ batchSize: BATCH_SIZE }),
      );
    },
  };
}
