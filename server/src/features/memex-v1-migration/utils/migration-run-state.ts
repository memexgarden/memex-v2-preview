import { Effect } from "effect";
import { attemptWrite } from "../../core/utils/attempt";
import { ACTIVE_RUN_STATUSES } from "../storage/memex-v1-migration-progress-storage";
import type { MigrationWorkerContext } from "./migration-worker-context";

export class MigrationStoppedError extends Error {
  constructor() {
    super("Migration paused or cancelled; no more items start");
    this.name = "MigrationStoppedError";
  }
}

/** Writes to the run that this worker does, unless someone paused or ended it. */
export function updateActiveRun(
  context: Pick<MigrationWorkerContext, "db" | "activity">,
  runId: string,
  values: Record<string, unknown>,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (context.activity.stopped) {
      return yield* Effect.fail(context.activity.stopped);
    }
    const isActive = yield* attemptWrite(async () => {
      const { data, error } = await context.db
        .from("user_data_migration_runs")
        .update(values)
        .eq("id", runId)
        .in("status", ACTIVE_RUN_STATUSES)
        .neq("stage", "paused")
        .select("id")
        .maybeSingle();
      if (error) throw error;
      return data != null;
    });
    if (!isActive) {
      context.activity.stopped = new MigrationStoppedError();
      return yield* Effect.fail(context.activity.stopped);
    }
  });
}

/**
 * Stops the worker when someone paused or ended the run, and keeps
 * `updated_at` current, which decides whether a restart may resume the run.
 * Admin operations work on a run that is not active, so it skips them.
 */
export function confirmRunActive(
  context: Pick<MigrationWorkerContext, "db" | "activity">,
  runId: string,
  options: { madeProgress?: boolean } = {},
): Effect.Effect<void, unknown> {
  return Effect.suspend(() =>
    context.activity.runId === runId
      ? updateActiveRun(context, runId, {
          updated_at: new Date().toISOString(),
          // Only starts without progress count towards the restart limit.
          ...(options.madeProgress ? { consecutive_failures: 0 } : {}),
        })
      : Effect.void,
  );
}

export function setRunStage(
  context: Pick<MigrationWorkerContext, "db" | "activity">,
  runId: string,
  stage: string,
): Effect.Effect<void, unknown> {
  return Effect.suspend(() =>
    context.activity.runId === runId
      ? updateActiveRun(context, runId, { stage })
      : Effect.void,
  );
}
