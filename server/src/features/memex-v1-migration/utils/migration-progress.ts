import { Effect } from "effect";
import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import { getMigrationErrorMessage } from "./migration-error-message";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";

export function checkpointItem(
  context: Pick<MigrationWorkerContext, "progress">,
  itemId: string,
  error: string | null,
  resolvedContentId?: string,
): void {
  const request = context.progress.requests.get(itemId);
  if (!request) return;
  context.progress.pendingCheckpoints.set(request.id, {
    id: request.id,
    completedAt: error ? null : new Date().toISOString(),
    error,
    resolvedContentId,
  });
}

export function recordItemFailure(
  context: Pick<MigrationWorkerContext, "backendSentry" | "progress">,
  run: MigrationRun,
  itemId: string,
  error: unknown,
): void {
  const message = getMigrationErrorMessage(error);
  context.progress.itemFailures.set(itemId, message.slice(0, 500));
  checkpointItem(context, itemId, message.slice(0, 500));
  context.backendSentry.captureException(
    error instanceof Error ? error : new Error(message),
    {
      context: "memex-v1-migration.item",
      extras: {
        runId: run.id,
        itemId,
        destinationUserId: run.destination_user_id,
      },
    },
  );
}

export async function persistProgress(
  context: Pick<
    MigrationWorkerContext,
    "progressStorage" | "progress" | "lease"
  >,
  runId: string,
): Promise<void> {
  const checkpoints = [...context.progress.pendingCheckpoints.values()];
  if (!checkpoints.length) return;
  await context.progressStorage.checkpointRequests(
    runId,
    checkpoints,
    context.lease.active?.workerId,
  );
  for (const checkpoint of checkpoints) {
    if (context.progress.pendingCheckpoints.get(checkpoint.id) === checkpoint) {
      context.progress.pendingCheckpoints.delete(checkpoint.id);
    }
  }
}

export async function loadProgress(
  context: Pick<MigrationWorkerContext, "progressStorage" | "progress">,
  runId: string,
): Promise<void> {
  context.progress.completedContent = new Map();
  context.progress.completedAnnotations = new Set();
  context.progress.itemFailures = new Map();
  context.progress.pendingCheckpoints.clear();
  await runBoundaryEffect(loadRequests(context, runId));
  for (const [itemId, request] of context.progress.requests) {
    const result = request.result_payload;
    const resolvedId =
      result &&
      typeof result === "object" &&
      !Array.isArray(result) &&
      typeof result.resolvedContentId === "string"
        ? result.resolvedContentId
        : request.content_entity_id;
    // The pipeline may have finished after a pause, before its migration checkpoint.
    const completed =
      !request.migration_error &&
      request.overall_status !== "failed" &&
      (request.migration_completed_at ||
        (request.migration_item_kind === "content" &&
          request.overall_status === "completed"));
    if (completed && resolvedId && request.migration_item_kind === "content") {
      context.progress.completedContent.set(itemId, resolvedId);
    } else if (completed && request.migration_item_kind === "annotation") {
      context.progress.completedAnnotations.add(itemId);
    } else if (request.migration_error || request.overall_status === "failed") {
      context.progress.itemFailures.set(
        itemId,
        request.migration_error ??
          request.last_error_message ??
          "Content processing failed",
      );
    }
  }
}

export function loadRequests(
  context: Pick<MigrationWorkerContext, "progressStorage" | "progress">,
  runId: string,
) {
  return Effect.gen(function* () {
    context.progress.requests.clear();
    for (const row of yield* context.progressStorage.listRequests(runId))
      if (row.migration_item_id)
        context.progress.requests.set(row.migration_item_id, row);
  });
}

export function contentManifestProgress(
  context: Pick<MigrationWorkerContext, "progress">,
): {
  total: number;
  pending: number;
} {
  const contentRequests = [...context.progress.requests.values()].filter(
    (request) => request.migration_item_kind === "content",
  );
  return {
    total: contentRequests.length,
    pending: contentRequests.filter(
      (request) =>
        request.overall_status !== "completed" &&
        request.overall_status !== "failed",
    ).length,
  };
}
