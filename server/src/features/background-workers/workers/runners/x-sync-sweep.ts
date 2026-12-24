import { Effect, Schedule } from "effect";
import type { BackendSentryServiceInterface } from "../../../error-handling/types";
import { attempt } from "../../../core/utils/attempt";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { createRunnerLogger } from "../../utils/runner-logger";
import { createWorkerLockService } from "../dependencies";
import type { BackgroundWorkerActivityReporter } from "../../types";
import type { BackgroundWorkerLockService } from "../../services/background-worker-lock-service";
import type { SweepXSyncOutput } from "@app/common/features/x-sync/types";
import { createXSyncWorkerFunctionDeps } from "./x-history-import";

const SWEEP_INTERVAL = "15 minutes";
const SWEEP_BATCH_SIZE = 10;
const LOCK_NAME = "memex-background-worker:x-sync-sweep";

function createSweepDependencies() {
  const deps = createXSyncWorkerFunctionDeps(
    "http://localhost/background-workers/x-sync-sweep",
  );
  return {
    sentry: deps.services.backendSentry,
    lock: createWorkerLockService("memex-x-sync-sweep-lock"),
    sweep: () =>
      deps.xSyncWorkflow
        .createLogic(deps)
        .sweep({ batchSize: SWEEP_BATCH_SIZE }),
  };
}

/**
 * Sweeps X sync connections every 15 minutes. Pausing and resuming
 * connections in the sweep are not claimed per row, so a Postgres advisory
 * lock lets one worker replica sweep at a time; the others skip that tick.
 */
export function createXSyncSweepRunner({
  activity,
  consoleLike,
  createDependencies = createSweepDependencies,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "error">;
  createDependencies?: () => {
    sentry: Pick<BackendSentryServiceInterface, "captureException">;
    lock: Pick<BackgroundWorkerLockService, "runExclusive">;
    sweep: () => Promise<SweepXSyncOutput>;
  };
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const { lock, sentry, sweep } = createDependencies();
  const lifetime = new AbortController();
  let schedule: Promise<void> | null = null;
  let activeSweep: ReturnType<typeof runSweep> | null = null;

  function reportError(error: unknown) {
    logger.error("[x-sync-sweep-runner] failed", { error });
    sentry.captureException(error, {
      context: "background-workers.x-sync-sweep",
    });
  }

  function runSweep() {
    const finishCheck = activity?.beginWorkCheck("x-sync-sweep");
    let didWork = false;
    return runBoundaryEffect(
      lock
        .runExclusive({
          lockName: LOCK_NAME,
          onClientError: reportError,
          job: attempt(sweep),
        })
        .pipe(
          Effect.tap((outcome) =>
            Effect.sync(() => {
              if (!outcome.acquired) return;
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
            }),
          ),
          Effect.ensuring(
            Effect.sync(() =>
              finishCheck?.({ didWork, hasPendingWork: false }),
            ),
          ),
        ),
    );
  }

  function run() {
    activeSweep ??= runSweep().finally(() => {
      activeSweep = null;
    });
    return activeSweep;
  }

  return {
    async start() {
      schedule ??= runBoundaryEffect(
        attempt(run).pipe(
          Effect.catch((error) => Effect.sync(() => reportError(error))),
          Effect.repeat(Schedule.fixed(SWEEP_INTERVAL)),
          Effect.asVoid,
        ),
        { signal: lifetime.signal },
      ).catch(() => {});
    },
    async stop() {
      lifetime.abort();
      // A sweep that runs ends by itself: it has claimed its connections, and
      // a cut would leave them claimed and without their sync of the day.
      await Promise.allSettled([schedule, activeSweep]);
    },
    run,
  };
}
