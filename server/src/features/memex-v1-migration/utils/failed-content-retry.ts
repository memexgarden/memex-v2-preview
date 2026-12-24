import { Effect } from "effect";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { attempt } from "../../core/utils/attempt";
import { persistContent } from "./content-import";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import { loadProgress, persistProgress } from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import { projectMemexV1Snapshot } from "./projection";
import { persistContentTagRelationships, persistTags } from "./tag-import";

export type MemexV1FailedContentRetryResult = {
  runId: string;
  dryRun: boolean;
  recordedFailures: number;
  retryableContent: number;
  skippedNonContentFailures: number;
  succeeded: number;
  failed: number;
  verifiedLibraryRows: number;
  contentTypes: Record<string, number>;
  remainingFailureMessages: Record<string, number>;
  items?: Array<{
    contentId: string;
    sourceContentType: string;
    contentType: string;
    url: string;
    previousFailure: string;
  }>;
};

export type MemexV1FailedContentRetryOptions = {
  dryRun?: boolean;
  includeItems?: boolean;
  contentTypes?: string[];
};

export function retryFailedContentItems(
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
    | "activity"
  >,
  runId: string,
  options: MemexV1FailedContentRetryOptions = {},
): Effect.Effect<MemexV1FailedContentRetryResult, unknown> {
  return Effect.gen(function* () {
    const runData = yield* readPostgrestEffect((signal) =>
      context.db
        .from("user_data_migration_runs")
        .select(
          "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, failure_metadata",
        )
        .eq("id", runId)
        .abortSignal(signal)
        .single(),
    );
    if (runData.stage !== "paused") {
      return yield* Effect.fail(
        new Error(
          `Failed-content retry requires a paused migration; ${runId} is at ${runData.stage}`,
        ),
      );
    }

    const run = runData as MigrationRun;
    yield* loadProgress(context, runId);
    const recordedFailureIds = new Set(context.progress.itemFailures.keys());
    const snapshot = yield* attempt(() =>
      context.source.readSnapshot(run.legacy_firebase_uid),
    );
    const projection = yield* attempt(() =>
      projectMemexV1Snapshot({
        snapshot,
        destinationUserId: run.destination_user_id,
      }),
    );
    const allRetryContent = earliestContentItems(projection.content).filter(
      (item) => recordedFailureIds.has(item.contentId),
    );
    const requestedContentTypes = new Set(
      (options.contentTypes ?? [])
        .map((contentType) => contentType.trim())
        .filter(Boolean),
    );
    const retryContent = allRetryContent.filter(
      (item) =>
        requestedContentTypes.size === 0 ||
        requestedContentTypes.has(item.contentType),
    );
    const allRetryContentIds = new Set(
      allRetryContent.map((item) => item.contentId),
    );
    const retryContentIds = new Set(retryContent.map((item) => item.contentId));
    const contentTypes = retryContent.reduce<Record<string, number>>(
      (counts, item) => {
        counts[item.contentType] = (counts[item.contentType] ?? 0) + 1;
        return counts;
      },
      {},
    );
    const baseResult = {
      runId,
      dryRun: options.dryRun ?? false,
      recordedFailures: recordedFailureIds.size,
      retryableContent: retryContent.length,
      skippedNonContentFailures:
        recordedFailureIds.size - allRetryContentIds.size,
      contentTypes,
      ...(options.includeItems
        ? {
            items: retryContent.map((item) => ({
              contentId: item.contentId,
              sourceContentType: item.sourceContentType,
              contentType: item.contentType,
              url: item.url,
              previousFailure:
                context.progress.itemFailures.get(item.contentId) ?? "",
            })),
          }
        : {}),
    };
    if (options.dryRun) {
      return {
        ...baseResult,
        succeeded: 0,
        failed: 0,
        verifiedLibraryRows: 0,
        remainingFailureMessages: {},
      };
    }

    yield* persistContent(context, {
      run,
      projection: {
        ...projection,
        content: retryContent,
        contentTagRelationships: projection.contentTagRelationships.filter(
          (relationship) => retryContentIds.has(relationship.contentId),
        ),
        annotations: [],
        annotationTagRelationships: [],
      },
      options: {
        continueOnError: true,
        concurrency: 2,
        persistProgress: true,
      },
    });
    const resolvedTagIds = yield* persistTags(context, {
      run,
      projection,
    });
    yield* persistContentTagRelationships(context, {
      run,
      projection: {
        ...projection,
        content: retryContent,
        contentTagRelationships: projection.contentTagRelationships.filter(
          (relationship) => retryContentIds.has(relationship.contentId),
        ),
      },
      resolvedTagIds,
      resolvedContentIds: context.progress.completedContent,
    });

    const succeededIds = new Set(
      [...retryContentIds].filter(
        (id) => !context.progress.itemFailures.has(id),
      ),
    );
    const canonicalIds = [...succeededIds]
      .map((id) => context.progress.completedContent.get(id))
      .filter((id): id is string => Boolean(id));
    const libraryRows =
      canonicalIds.length === 0
        ? []
        : yield* readPostgrestEffect((signal) =>
            context.db
              .from("user_content_entities")
              .select("content_id")
              .eq("user_id", run.destination_user_id)
              .in("content_id", canonicalIds)
              .abortSignal(signal),
          );

    yield* persistProgress(context, runId);

    const remainingFailureMessages = [
      ...context.progress.itemFailures.values(),
    ].reduce<Record<string, number>>((counts, message) => {
      counts[message] = (counts[message] ?? 0) + 1;
      return counts;
    }, {});
    return {
      ...baseResult,
      succeeded: succeededIds.size,
      failed: retryContent.length - succeededIds.size,
      verifiedLibraryRows: libraryRows.length,
      remainingFailureMessages,
    };
  });
}
