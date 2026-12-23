import { Effect } from "effect";
import { createRunnerLogger } from "../../utils/runner-logger";
import { createWorkerLockService } from "../dependencies";
import type { BackgroundWorkerActivityReporter } from "../../types";
import {
  createClaimedJobTracker,
  createWorkerScope,
  runExclusiveLockEffect,
  type WorkerScope,
} from "../worker-scopes";
import { createXSyncWorkerFunctionDeps } from "./x-history-import";

const SWEEP_INTERVAL_MS = 15 * 60_000;
const SWEEP_BATCH_SIZE = 10;
const LOCK_NAME = "memex-background-worker:x-sync-sweep";

/**
 * Sweeps X sync connections every 15 minutes. Pausing and resuming
 * connections in the sweep are not claimed per row, so a Postgres advisory
 * lock lets one worker replica sweep at a time; the others skip that tick.
 */
export function createXSyncSweepRunner({
  activity,
  consoleLike,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "error">;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const deps = createXSyncWorkerFunctionDeps(
    "http://localhost/background-workers/x-sync-sweep",
  );
  const lock = createWorkerLockService("memex-x-sync-sweep-lock");
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let activeSweep: ReturnType<typeof runSweep> | null = null;

  function reportError(error: unknown) {
    logger.error("[x-sync-sweep-runner] failed", { error });
    deps.services.backendSentry.captureException(error, {
      context: "background-workers.x-sync-sweep",
    });
  }

  async function runSweep() {
    const finishCheck = activity?.beginWorkCheck("x-sync-sweep");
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
            deps.xSyncWorkflow.createLogic(deps).sweep({
              batchSize: SWEEP_BATCH_SIZE,
            }),
        });
        if (outcome.acquired) {
          const {
            processedUserCount,
            failedUserCount,
            pausedUserCount,
            savedItemCount,
          } = outcome.result;
          didWork =
            processedUserCount > 0 ||
            failedUserCount > 0 ||
            pausedUserCount > 0 ||
            savedItemCount > 0;
          logger.info("[x-sync-sweep-runner] swept", {
            ...outcome.result,
          });
        }
        return outcome;
      }),
    );
  }

  function sweep() {
    activeSweep ??= runSweep().finally(() => {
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
        delayMs: SWEEP_INTERVAL_MS,
        callback: () => {
          void sweep().catch(reportError);
        },
      });
      void sweep().catch(reportError);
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
      return sweep();
    },
  };
}
