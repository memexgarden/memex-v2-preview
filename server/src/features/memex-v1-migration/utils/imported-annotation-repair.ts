import {
  type AnnotationPersistenceFailure,
  persistAnnotations,
} from "./annotation-import";
import type { MemexV1Projection } from "./contracts";
import { loadProgress } from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import { projectMemexV1Snapshot } from "./projection";
import { persistTags } from "./tag-import";
import { loadUserOwnedContentIds } from "./user-owned-content-ids";

export type MemexV1AnnotationRepairResult = {
  projected: number;
  repaired: number;
  deletedEmpty: number;
  notYetImported: number;
  retries: number;
  dryRun: boolean;
  images: number;
  screenshotSelectors: number;
  missingParents: number;
};

export type MemexV1AnnotationRepairOptions = {
  dryRun?: boolean;
  imagesOnly?: boolean;
};

export async function repairImportedAnnotations(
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
  options: MemexV1AnnotationRepairOptions = {},
): Promise<MemexV1AnnotationRepairResult> {
  const { data, error } = await context.db
    .from("user_data_migration_runs")
    .select(
      "id, legacy_firebase_uid, destination_user_id, consecutive_failures, lease_owner, lease_expires_at",
    )
    .eq("id", runId)
    .single();
  if (error) throw error;
  const run = data as MigrationRun;
  if (
    run.lease_owner &&
    run.lease_expires_at &&
    Date.parse(run.lease_expires_at) > Date.now()
  ) {
    throw new Error("Pause the migration before repairing annotations");
  }
  await loadProgress(context, run.id);
  const snapshot = await context.source.readSnapshot(run.legacy_firebase_uid);
  const projection = await projectMemexV1Snapshot({
    snapshot,
    destinationUserId: run.destination_user_id,
  });
  const existingAnnotationIds = await loadUserOwnedContentIds(context, {
    userId: run.destination_user_id,
    contentIds: [
      ...projection.annotations.map((annotation) => annotation.id),
      ...projection.skippedAnnotationIds.map(
        (annotation) => annotation.annotationId,
      ),
    ],
  });
  const annotations = projection.annotations.filter((annotation) =>
    options.imagesOnly
      ? Boolean(annotation.images?.length)
      : existingAnnotationIds.has(annotation.id) ||
        Boolean(annotation.images?.length),
  );
  const repairedAnnotationIds = new Set(
    annotations.map((annotation) => annotation.id),
  );
  const annotationTagRelationships =
    projection.annotationTagRelationships.filter((relationship) =>
      repairedAnnotationIds.has(relationship.annotationId),
    );
  const repairTagIds = new Set(
    annotationTagRelationships.map((relationship) => relationship.tagId),
  );
  const repairProjection: MemexV1Projection = {
    ...projection,
    annotations,
    tags: projection.tags.filter((tag) => repairTagIds.has(tag.id)),
    annotationTagRelationships,
  };
  const existingParentIds = await loadUserOwnedContentIds(context, {
    userId: run.destination_user_id,
    contentIds: [
      ...new Set(annotations.map((annotation) => annotation.parentContentId)),
    ],
  });
  const resolvedContentIds = new Map(
    [...existingParentIds].map((contentId) => [contentId, contentId]),
  );
  const ownedMappedParentIds = await loadUserOwnedContentIds(context, {
    userId: run.destination_user_id,
    contentIds: [
      ...new Set(
        annotations.flatMap((annotation) => {
          const id = context.progress.completedContent.get(
            annotation.parentContentId,
          );
          return id ? [id] : [];
        }),
      ),
    ],
  });
  for (const annotation of annotations) {
    const resolvedId = context.progress.completedContent.get(
      annotation.parentContentId,
    );
    if (resolvedId && ownedMappedParentIds.has(resolvedId))
      resolvedContentIds.set(annotation.parentContentId, resolvedId);
  }
  const annotationsWithParents = annotations.filter((annotation) =>
    resolvedContentIds.has(annotation.parentContentId),
  );
  const missingParents = annotations.filter(
    (annotation) => !resolvedContentIds.has(annotation.parentContentId),
  ).length;
  const eligibleAnnotationIds = new Set(
    annotationsWithParents.map((annotation) => annotation.id),
  );
  const eligibleAnnotationTagRelationships =
    repairProjection.annotationTagRelationships.filter((relationship) =>
      eligibleAnnotationIds.has(relationship.annotationId),
    );
  const eligibleTagIds = new Set(
    eligibleAnnotationTagRelationships.map(
      (relationship) => relationship.tagId,
    ),
  );
  const eligibleRepairProjection: MemexV1Projection = {
    ...repairProjection,
    annotations: annotationsWithParents,
    tags: repairProjection.tags.filter((tag) => eligibleTagIds.has(tag.id)),
    annotationTagRelationships: eligibleAnnotationTagRelationships,
  };
  const images = new Set(
    annotationsWithParents.flatMap((annotation) =>
      (annotation.images ?? []).map((image) => image.id),
    ),
  ).size;
  const screenshotSelectors = new Set(
    annotationsWithParents.flatMap((annotation) =>
      (annotation.images ?? []).flatMap((image) =>
        image.selectorId ? [image.selectorId] : [],
      ),
    ),
  ).size;
  if (options.dryRun)
    return {
      projected: annotations.length,
      repaired: 0,
      deletedEmpty: 0,
      notYetImported: annotations.filter(
        (annotation) => !existingAnnotationIds.has(annotation.id),
      ).length,
      retries: 0,
      dryRun: true,
      images,
      screenshotSelectors,
      missingParents,
    };
  const resolvedTagIds = await persistTags(context, {
    run,
    projection: eligibleRepairProjection,
    workerId: null,
  });
  let pendingProjection = eligibleRepairProjection;
  let failures: AnnotationPersistenceFailure[] = [];
  let retries = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    failures = await persistAnnotations(context, {
      run,
      projection: pendingProjection,
      resolvedTagIds,
      resolvedContentIds,
      workerId: null,
      options: { continueOnError: true, persistProgress: true },
    });
    if (failures.length === 0) break;
    retries += 1;
    const failedIds = new Set(failures.map((failure) => failure.annotationId));
    pendingProjection = {
      ...eligibleRepairProjection,
      annotations: eligibleRepairProjection.annotations.filter((annotation) =>
        failedIds.has(annotation.id),
      ),
      annotationTagRelationships:
        eligibleRepairProjection.annotationTagRelationships.filter(
          (relationship) => failedIds.has(relationship.annotationId),
        ),
    };
  }
  if (failures.length > 0) {
    throw new Error(
      `Failed to repair ${failures.length} annotations after retries: ${failures
        .slice(0, 5)
        .map((failure) => `${failure.annotationId}: ${failure.message}`)
        .join("; ")}`,
    );
  }

  let deletedEmpty = 0;
  const deletedEmptyContentIds: string[] = [];
  for (const skipped of options.imagesOnly
    ? []
    : projection.skippedAnnotationIds) {
    if (!existingAnnotationIds.has(skipped.annotationId)) continue;
    await context.backendContext.storage.pageInteractions.deleteAnnotationByContentId(
      skipped.annotationId,
      { user_id: run.destination_user_id },
    );
    deletedEmptyContentIds.push(skipped.annotationId);
    if (skipped.selectorId) {
      await context.backendContext.storage.pageInteractions.deleteSelectorByContentId(
        skipped.selectorId,
        { user_id: run.destination_user_id },
      );
      deletedEmptyContentIds.push(skipped.selectorId);
    }
    deletedEmpty += 1;
  }
  if (deletedEmptyContentIds.length > 0) {
    const syncDeps = context.createFunctionDeps(run.destination_user_id);
    const uniqueDeletedContentIds = [...new Set(deletedEmptyContentIds)];
    try {
      for (const contentId of uniqueDeletedContentIds) {
        await syncDeps.searchWorkflow.deleteSearchContentPoints({
          deps: syncDeps,
          contentId,
        });
      }
    } catch (syncError) {
      context.backendSentry.captureException(syncError, {
        context:
          "memex-v1-migration:repair-delete-empty-annotations:qdrant-sync",
        extras: {
          runId: run.id,
          userId: run.destination_user_id,
          contentCount: uniqueDeletedContentIds.length,
        },
      });
      throw syncError;
    }
  }

  return {
    projected: annotations.length,
    repaired: annotationsWithParents.length,
    deletedEmpty,
    notYetImported: 0,
    retries,
    dryRun: false,
    images,
    screenshotSelectors,
    missingParents,
  };
}
