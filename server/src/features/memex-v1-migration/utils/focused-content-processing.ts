import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import { persistContent } from "./content-import";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import {
  isContentProcessingPending,
  MIGRATION_SAVE_CONCURRENCY,
} from "./migration-item-save";
import { loadProgress } from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import { projectMemexV1Snapshot } from "./projection";

export type MemexV1FocusedContentResult = {
  runId: string;
  requestedLimit: number;
  excludedPreviouslyAttempted: number;
  selected: number;
  selectedPreviouslyFailed: number;
  succeeded: number;
  failed: number;
  elapsedMilliseconds: number;
  contentTypes: Record<string, number>;
  failures: Array<{
    contentId: string;
    url: string;
    message: string;
  }>;
};

export type MemexV1FocusedContentOptions = {
  excludeAttemptedSince?: string;
  includePreviouslyFailed?: boolean;
};

export async function runFocusedPendingContentItems(
  context: Pick<
    MigrationWorkerContext,
    | "db"
    | "source"
    | "contentPipeline"
    | "progressStorage"
    | "backendContext"
    | "backendSentry"
    | "createFunctionDeps"
    | "progress"
    | "lease"
  >,
  runId: string,
  limit = 300,
  options: MemexV1FocusedContentOptions = {},
): Promise<MemexV1FocusedContentResult> {
  const normalizedLimit = Math.max(1, Math.min(Math.trunc(limit), 300));
  const { data: runData, error: runError } = await context.db
    .from("user_data_migration_runs")
    .select(
      "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, lease_owner, lease_expires_at",
    )
    .eq("id", runId)
    .single();
  if (runError) throw runError;
  if (!["paused", "items_failed"].includes(runData.stage)) {
    throw new Error(
      `Focused content processing requires a paused or item-failed migration; ${runId} is at ${runData.stage}`,
    );
  }
  if (
    runData.lease_owner &&
    runData.lease_expires_at &&
    Date.parse(runData.lease_expires_at) > Date.now()
  ) {
    throw new Error(
      "Focused content processing requires an unleased migration run",
    );
  }

  const run = runData as MigrationRun;
  await loadProgress(context, runId);
  let excludedContentIds = new Set<string>();
  if (options.excludeAttemptedSince) {
    const parsedTimestamp = Date.parse(options.excludeAttemptedSince);
    if (Number.isNaN(parsedTimestamp)) {
      throw new Error("excludeAttemptedSince must be an ISO timestamp");
    }
    excludedContentIds = await context.progressStorage.listAttemptedItemIds({
      runId,
      since: new Date(parsedTimestamp).toISOString(),
    });
  }
  const snapshot = await context.source.readSnapshot(run.legacy_firebase_uid);
  const projection = await projectMemexV1Snapshot({
    snapshot,
    destinationUserId: run.destination_user_id,
  });
  const unresolvedContent = earliestContentItems(projection.content).filter(
    (item) =>
      !context.progress.completedContent.has(item.contentId) &&
      !excludedContentIds.has(item.contentId),
  );
  const untouchedContent = unresolvedContent.filter(
    (item) => !context.progress.itemFailures.has(item.contentId),
  );
  const previouslyFailedContent = unresolvedContent.filter((item) =>
    context.progress.itemFailures.has(item.contentId),
  );
  const selectedContent = [
    ...untouchedContent,
    ...(options.includePreviouslyFailed === false
      ? []
      : previouslyFailedContent),
  ].slice(0, normalizedLimit);
  const selectedPreviouslyFailed = selectedContent.filter((item) =>
    context.progress.itemFailures.has(item.contentId),
  ).length;
  const selectedIds = new Set(selectedContent.map((item) => item.contentId));
  for (const contentId of selectedIds) {
    context.progress.itemFailures.delete(contentId);
  }
  const contentTypes = selectedContent.reduce<Record<string, number>>(
    (counts, item) => {
      counts[item.contentType] = (counts[item.contentType] ?? 0) + 1;
      return counts;
    },
    {},
  );
  const startedAt = Date.now();

  try {
    await runBoundaryEffect(
      persistContent(context, {
        run,
        projection: {
          ...projection,
          content: selectedContent,
          contentTagRelationships: [],
          annotations: [],
          annotationTagRelationships: [],
        },
        workerId: null,
        options: {
          continueOnError: true,
          concurrency: MIGRATION_SAVE_CONCURRENCY,
          persistProgress: true,
        },
      }),
    );
  } catch (error) {
    if (!isContentProcessingPending(error)) {
      throw error;
    }
  }

  const failures = selectedContent.flatMap((item) => {
    const message = context.progress.itemFailures.get(item.contentId);
    return message
      ? [{ contentId: item.contentId, url: item.url, message }]
      : [];
  });
  const succeeded = [...selectedIds].filter((contentId) =>
    context.progress.completedContent.has(contentId),
  ).length;
  return {
    runId,
    requestedLimit: normalizedLimit,
    excludedPreviouslyAttempted: excludedContentIds.size,
    selected: selectedContent.length,
    selectedPreviouslyFailed,
    succeeded,
    failed: failures.length,
    elapsedMilliseconds: Date.now() - startedAt,
    contentTypes,
    failures,
  };
}
