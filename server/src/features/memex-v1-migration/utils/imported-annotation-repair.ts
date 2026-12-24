import { Effect } from "effect";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { attempt } from "../../core/utils/attempt";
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

export function repairImportedAnnotations(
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
  options: MemexV1AnnotationRepairOptions = {},
): Effect.Effect<MemexV1AnnotationRepairResult, unknown> {
  return Effect.gen(function* () {
    const data = yield* readPostgrestEffect((signal) =>
      context.db
        .from("user_data_migration_runs")
        .select(
          "id, legacy_firebase_uid, destination_user_id, consecutive_failures",
        )
        .eq("id", runId)
        .abortSignal(signal)
        .single(),
    );
    const run = data as MigrationRun;
    yield* loadProgress(context, run.id);
    const snapshot = yield* attempt(() =>
      context.source.readSnapshot(run.legacy_firebase_uid),
    );
    const projection = yield* attempt(() =>
      projectMemexV1Snapshot({
        snapshot,
        destinationUserId: run.destination_user_id,
      }),
    );
    const existingAnnotationIds = yield* loadUserOwnedContentIds(context, {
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
    const existingParentIds = yield* loadUserOwnedContentIds(context, {
      userId: run.destination_user_id,
      contentIds: [
        ...new Set(annotations.map((annotation) => annotation.parentContentId)),
      ],
    });
    const resolvedContentIds = new Map(
      [...existingParentIds].map((contentId) => [contentId, contentId]),
    );
    const ownedMappedParentIds = yield* loadUserOwnedContentIds(context, {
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
    const resolvedTagIds = yield* persistTags(context, {
      run,
      projection: eligibleRepairProjection,
    });
    let pendingProjection = eligibleRepairProjection;
    let failures: AnnotationPersistenceFailure[] = [];
    let retries = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      failures = yield* persistAnnotations(context, {
        run,
        projection: pendingProjection,
        resolvedTagIds,
        resolvedContentIds,
        options: { continueOnError: true, persistProgress: true },
      });
      if (failures.length === 0) break;
      retries += 1;
      const failedIds = new Set(
        failures.map((failure) => failure.annotationId),
      );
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
      return yield* Effect.fail(
        new Error(
          `Failed to repair ${failures.length} annotations after retries: ${failures
            .slice(0, 5)
            .map((failure) => `${failure.annotationId}: ${failure.message}`)
            .join("; ")}`,
        ),
      );
    }

    const emptyAnnotations = options.imagesOnly
      ? []
      : projection.skippedAnnotationIds.filter((skipped) =>
          existingAnnotationIds.has(skipped.annotationId),
        );
    yield* deleteEmptyAnnotations(context, run, emptyAnnotations);

    return {
      projected: annotations.length,
      repaired: annotationsWithParents.length,
      deletedEmpty: emptyAnnotations.length,
      notYetImported: 0,
      retries,
      dryRun: false,
      images,
      screenshotSelectors,
      missingParents,
    };
  });
}

/** Deletes annotations without content, and what the search holds of them. */
function deleteEmptyAnnotations(
  context: Pick<
    MigrationWorkerContext,
    "backendContext" | "backendSentry" | "createFunctionDeps"
  >,
  run: MigrationRun,
  annotations: MemexV1Projection["skippedAnnotationIds"],
): Effect.Effect<void, unknown> {
  if (annotations.length === 0) return Effect.void;
  const { pageInteractions } = context.backendContext.storage;
  const owner = { user_id: run.destination_user_id };
  const deletedContentIds = new Set<string>();
  return Effect.gen(function* () {
    for (const { annotationId, selectorId } of annotations) {
      yield* attempt(() =>
        pageInteractions.deleteAnnotationByContentId(annotationId, owner),
      );
      deletedContentIds.add(annotationId);
      if (selectorId) {
        yield* attempt(() =>
          pageInteractions.deleteSelectorByContentId(selectorId, owner),
        );
        deletedContentIds.add(selectorId);
      }
    }
    const deps = context.createFunctionDeps(run.destination_user_id);
    yield* Effect.forEach(
      deletedContentIds,
      (contentId) =>
        attempt(() =>
          deps.searchWorkflow.deleteSearchContentPoints({ deps, contentId }),
        ),
      { discard: true },
    ).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          context.backendSentry.captureException(error, {
            context:
              "memex-v1-migration:repair-delete-empty-annotations:qdrant-sync",
            extras: {
              runId: run.id,
              userId: run.destination_user_id,
              contentCount: deletedContentIds.size,
            },
          });
        }),
      ),
    );
  }).pipe(Effect.uninterruptible);
}
