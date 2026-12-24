import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Effect, Schedule } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

const UPDATE_CHECK_DELAY = "1 minute";
const UPDATE_CHECK_INTERVAL = "15 minutes";
const BACKUP_CHECK_INTERVAL = "1 minute";

/**
 * Checks for an update and for a due backup while the server is up. A check
 * that fails is logged, and the next one still runs. A stop starts no further
 * check and does not cut the one that runs.
 */
export function startInstanceSchedules(deps: {
  checkForUpdate: Effect.Effect<void, unknown>;
  runDueBackup: Effect.Effect<void, unknown>;
  logger: Pick<LoggerServiceInterface, "error">;
}): { stop(): void } {
  const lifetime = new AbortController();
  const logged = (check: Effect.Effect<void, unknown>, message: string) =>
    check.pipe(
      Effect.catch((error) =>
        Effect.sync(() => deps.logger.error(message, { error })),
      ),
      Effect.uninterruptible,
    );
  const updates = logged(
    deps.checkForUpdate,
    "Automatic Memex update check failed",
  ).pipe(
    Effect.repeat(Schedule.fixed(UPDATE_CHECK_INTERVAL)),
    Effect.delay(UPDATE_CHECK_DELAY),
  );
  const backups = logged(deps.runDueBackup, "Backup check failed").pipe(
    Effect.repeat(Schedule.fixed(BACKUP_CHECK_INTERVAL)),
    Effect.delay(BACKUP_CHECK_INTERVAL),
  );
  void runBoundaryEffect(
    Effect.all([updates, backups], { concurrency: "unbounded", discard: true }),
    { signal: lifetime.signal },
  ).catch((error) => {
    if (!lifetime.signal.aborted) {
      deps.logger.error("Instance schedules ended", { error });
    }
  });
  return { stop: () => lifetime.abort() };
}
