import type { MigrationWorkerContext } from "./migration-worker-context";

export class MigrationLeaseLostError extends Error {
  constructor() {
    super("Migration paused or worker lease lost; no more items will start");
  }
}

export async function updateRun(
  context: Pick<MigrationWorkerContext, "db" | "lease">,
  runId: string,
  values: Record<string, unknown>,
): Promise<void> {
  if (context.lease.error) throw context.lease.error;
  let query = context.db
    .from("user_data_migration_runs")
    .update(values)
    .eq("id", runId);
  if (context.lease.active?.runId === runId) {
    query = query
      .eq("lease_owner", context.lease.active.workerId)
      .gt("lease_expires_at", new Date().toISOString())
      .neq("stage", "paused");
  }
  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw error;
  if (!data) throw new MigrationLeaseLostError();
}

export async function renewLease(
  context: Pick<MigrationWorkerContext, "db" | "lease">,
  runId: string,
  workerId: string | null,
): Promise<void> {
  if (!workerId) return;
  if (context.lease.error) throw context.lease.error;
  const { data, error } = await context.db
    .from("user_data_migration_runs")
    .update({
      lease_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    })
    .eq("id", runId)
    .eq("lease_owner", workerId)
    .gt("lease_expires_at", new Date().toISOString())
    .neq("stage", "paused")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    context.lease.error = new MigrationLeaseLostError();
    throw context.lease.error;
  }
}

export async function deferForContentProcessing(
  context: Pick<MigrationWorkerContext, "db" | "lease">,
  runId: string,
): Promise<void> {
  await updateRun(context, runId, {
    status: "running",
    stage: "v1_content_processing",
    next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
    lease_owner: null,
    lease_expires_at: null,
    consecutive_failures: 0,
    failure_code: null,
  });
}
