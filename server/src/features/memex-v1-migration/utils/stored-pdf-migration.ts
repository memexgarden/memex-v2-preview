import { Effect } from "effect";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { attempt } from "../../core/utils/attempt";
import { persistContent } from "./content-import";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import { loadProgress } from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import { projectMemexV1Snapshot } from "./projection";
import { persistContentTagRelationships, persistTags } from "./tag-import";

export type MemexV1StoredPdfMigrationResult = {
  runId: string;
  dryRun: boolean;
  projected: number;
  selected: number;
  succeeded: number;
  failed: number;
  failures: Array<{
    contentId: string;
    uploadId: string;
    message: string;
  }>;
};

export type MemexV1StoredPdfMigrationOptions = { dryRun?: boolean };

export function migrateStoredPdfContent(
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
  options: MemexV1StoredPdfMigrationOptions = {},
): Effect.Effect<MemexV1StoredPdfMigrationResult, unknown> {
  return Effect.gen(function* () {
    const runData = yield* readPostgrestEffect((signal) =>
      context.db
        .from("user_data_migration_runs")
        .select(
          "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage",
        )
        .eq("id", runId)
        .abortSignal(signal)
        .single(),
    );
    if (!["paused", "items_failed", "completed"].includes(runData.stage)) {
      return yield* Effect.fail(
        new Error(
          `Stored-PDF migration requires a paused, item-failed, or completed migration; ${runId} is at ${runData.stage}`,
        ),
      );
    }

    const run = runData as MigrationRun;
    yield* loadProgress(context, runId);
    const snapshot = yield* attempt(() =>
      context.source.readSnapshot(run.legacy_firebase_uid),
    );
    const projection = yield* attempt(() =>
      projectMemexV1Snapshot({
        snapshot,
        destinationUserId: run.destination_user_id,
      }),
    );
    const storedPdfs = earliestContentItems(projection.content).filter(
      (item) => item.pdfSourceUploadId != null,
    );
    const selected = storedPdfs.filter(
      (item) => !context.progress.completedContent.has(item.contentId),
    );
    const baseResult = {
      runId,
      dryRun: options.dryRun ?? false,
      projected: storedPdfs.length,
      selected: selected.length,
    };
    if (options.dryRun) {
      return { ...baseResult, succeeded: 0, failed: 0, failures: [] };
    }

    const selectedIds = new Set(selected.map((item) => item.contentId));
    yield* persistContent(context, {
      run,
      projection: {
        ...projection,
        content: selected,
        contentTagRelationships: [],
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
        content: selected,
        contentTagRelationships: projection.contentTagRelationships.filter(
          (relationship) => selectedIds.has(relationship.contentId),
        ),
      },
      resolvedTagIds,
      resolvedContentIds: context.progress.completedContent,
    });

    const failures = selected.flatMap((item) => {
      const message = context.progress.itemFailures.get(item.contentId);
      return message && item.pdfSourceUploadId
        ? [
            {
              contentId: item.contentId,
              uploadId: item.pdfSourceUploadId,
              message,
            },
          ]
        : [];
    });
    return {
      ...baseResult,
      succeeded: selected.length - failures.length,
      failed: failures.length,
      failures,
    };
  });
}
