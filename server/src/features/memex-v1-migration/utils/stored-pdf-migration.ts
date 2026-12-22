import { runBoundaryEffect } from "../../core/handlers/handler-effect";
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

export async function migrateStoredPdfContent(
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
  options: MemexV1StoredPdfMigrationOptions = {},
): Promise<MemexV1StoredPdfMigrationResult> {
  const { data: runData, error: runError } = await context.db
    .from("user_data_migration_runs")
    .select(
      "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, lease_owner, lease_expires_at",
    )
    .eq("id", runId)
    .single();
  if (runError) throw runError;
  if (!["paused", "items_failed", "completed"].includes(runData.stage)) {
    throw new Error(
      `Stored-PDF migration requires a paused, item-failed, or completed migration; ${runId} is at ${runData.stage}`,
    );
  }
  if (
    runData.lease_owner &&
    runData.lease_expires_at &&
    Date.parse(runData.lease_expires_at) > Date.now()
  ) {
    throw new Error("Stored-PDF migration requires an unleased run");
  }

  const run = runData as MigrationRun;
  await loadProgress(context, runId);
  const snapshot = await context.source.readSnapshot(run.legacy_firebase_uid);
  const projection = await projectMemexV1Snapshot({
    snapshot,
    destinationUserId: run.destination_user_id,
  });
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
  await runBoundaryEffect(
    persistContent(context, {
      run,
      projection: {
        ...projection,
        content: selected,
        contentTagRelationships: [],
        annotations: [],
        annotationTagRelationships: [],
      },
      workerId: null,
      options: {
        continueOnError: true,
        concurrency: 2,
        persistProgress: true,
      },
    }),
  );
  const resolvedTagIds = await persistTags(context, {
    run,
    projection,
    workerId: null,
  });
  await persistContentTagRelationships(context, {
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
    workerId: null,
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
}
