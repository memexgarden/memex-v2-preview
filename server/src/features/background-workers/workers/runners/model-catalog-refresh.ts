import { Effect } from "effect";
import { createRunnerLogger } from "../../utils/runner-logger";
import {
  createWorkerFunctionDeps,
  createWorkerLockService,
  createWorkerDatabaseClient,
} from "../dependencies";
import type { BackgroundWorkerActivityReporter } from "../../types";
import {
  createClaimedJobTracker,
  createWorkerScope,
  runExclusiveLockEffect,
  type WorkerScope,
} from "../worker-scopes";

const REFRESH_HOUR_UTC = 3;
const LOCK_NAME = "memex-background-worker:model-catalog-refresh";

function msUntilNextRefresh(now: number): number {
  const next = new Date(now);
  next.setUTCHours(REFRESH_HOUR_UTC, 0, 0, 0);
  if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now;
}

/**
 * Refreshes the OpenRouter and AI IQ model catalogs daily at 03:00
 * UTC. Two refreshes that overlap can mark each other's rows unavailable, so a
 * Postgres advisory lock lets one worker replica refresh; the others skip.
 */
export function createModelCatalogRefreshRunner({
  activity,
  consoleLike,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "error">;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const deps = createWorkerFunctionDeps({
    db: createWorkerDatabaseClient(),
    requestUrl: "http://localhost/background-workers/model-catalog-refresh",
  });
  const lock = createWorkerLockService("memex-model-catalog-refresh-lock");
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let activeRefresh: ReturnType<typeof runRefresh> | null = null;

  function reportError(error: unknown) {
    logger.error("[model-catalog-refresh-runner] failed", { error });
    deps.services.backendSentry.captureException(error, {
      context: "ai-model-catalog:refresh",
    });
  }

  async function runRefresh() {
    const finishCheck = activity?.beginWorkCheck("model-catalog-refresh");
    let didWork = false;
    return activeJobs.run((job) =>
      Effect.gen(function* () {
        job.addFinalizer(() => {
          finishCheck?.({ didWork, hasPendingWork: false });
        });
        const outcome = yield* runExclusiveLockEffect(lock, {
          lockName: LOCK_NAME,
          onClientError: reportError,
          job: () =>
            deps.aiModelCatalogWorkflow.refreshOpenRouterModelCatalog({
              refreshedAt: new Date(deps.getServerTimestamp()).toISOString(),
            }),
        });
        if (outcome.acquired) {
          didWork = true;
          logger.info("[model-catalog-refresh-runner] refreshed", {
            ...outcome.result,
          });
        }
        return outcome;
      }),
    );
  }

  function refresh() {
    activeRefresh ??= runRefresh().finally(() => {
      activeRefresh = null;
    });
    return activeRefresh;
  }

  function scheduleNextRefresh(scope: WorkerScope) {
    if (scope.isStopping) return;
    scope.registerTimeout({
      delayMs: msUntilNextRefresh(Date.now()),
      callback: () => {
        if (scope.isStopping) return;
        scheduleNextRefresh(scope);
        void refresh().catch(reportError);
      },
    });
  }

  return {
    async start() {
      if (runnerScope && !runnerScope.isStopping) return;
      const scope = createWorkerScope();
      runnerScope = scope;
      await scope.registerFinalizer(() => activeJobs.drain());
      scheduleNextRefresh(scope);
      // A new installation has no catalog until the first refresh, and the
      // provider runtime needs one, so it does not wait for 03:00.
      if (
        !(await deps.storage.aiModelCatalog.hasModelCatalogs()) &&
        !scope.isStopping
      ) {
        void refresh().catch(reportError);
      }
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
    async run() {
      return refresh();
    },
  };
}
