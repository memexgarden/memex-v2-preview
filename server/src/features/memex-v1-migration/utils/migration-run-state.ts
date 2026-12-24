import { ACTIVE_RUN_STATUSES } from "../storage/memex-v1-migration-progress-storage";
import type { MigrationWorkerContext } from "./migration-worker-context";

export class MigrationStoppedError extends Error {
  constructor() {
    super("Migration paused, cancelled or interrupted; no more items start");
    this.name = "MigrationStoppedError";
  }
}

/** Writes to the run that this worker does, unless someone paused or ended it. */
export async function updateActiveRun(
  context: Pick<MigrationWorkerContext, "db" | "activity">,
  runId: string,
  values: Record<string, unknown>,
): Promise<void> {
  if (context.activity.stopped) throw context.activity.stopped;
  const { data, error } = await context.db
    .from("user_data_migration_runs")
    .update(values)
    .eq("id", runId)
    .in("status", ACTIVE_RUN_STATUSES)
    .neq("stage", "paused")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    context.activity.stopped = new MigrationStoppedError();
    throw context.activity.stopped;
  }
}

/**
 * Stops the worker when someone paused or ended the run, and keeps
 * `updated_at` current, which decides whether a restart may resume the run.
 * Admin operations work on a run that is not active, so it skips them.
 */
export async function confirmRunActive(
  context: Pick<MigrationWorkerContext, "db" | "activity">,
  runId: string,
  options: { madeProgress?: boolean } = {},
): Promise<void> {
  if (context.activity.runId !== runId) return;
  await updateActiveRun(context, runId, {
    updated_at: new Date().toISOString(),
    // Only starts without progress count towards the restart limit.
    ...(options.madeProgress ? { consecutive_failures: 0 } : {}),
  });
}

export async function setRunStage(
  context: Pick<MigrationWorkerContext, "db" | "activity">,
  runId: string,
  stage: string,
): Promise<void> {
  if (context.activity.runId !== runId) return;
  await updateActiveRun(context, runId, { stage });
}
