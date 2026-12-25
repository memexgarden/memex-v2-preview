import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { mapMutationsWithConcurrencyEffect } from "../../core/utils/map-with-concurrency";
import { toCommonJson } from "../../core/utils/to-common-json";
import { removeUnavailableAnnotationImageReferences } from "./annotation-images";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1AnnotationImage,
  type MemexV1ProjectedAnnotation,
  type MemexV1Projection,
} from "./contracts";
import { chunks } from "./memex-v1-migration-worker-helpers";
import { getMigrationErrorMessage } from "./migration-error-message";
import {
  isContentProcessingPending,
  MIGRATION_SAVE_CONCURRENCY,
  type MigrationItemPayload,
  saveAnnotationIdentity,
  saveMigrationItem,
} from "./migration-item-save";
import {
  checkpointItem,
  loadRequests,
  persistProgress,
  recordItemFailure,
} from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import {
  confirmRunActive,
  MigrationStoppedError,
  setRunStage,
} from "./migration-run-state";
import { createSaveWork } from "./save-work";
import { convertSvgAnnotationImageToWebp } from "./svg-annotation-image-conversion";
import { loadUserOwnedContentIds } from "./user-owned-content-ids";

/** The server refuses a request whose URL names some hundred IDs more. */
const STALE_REFERENCES_PER_DELETE = 200;

type ImageAsset = { bytes: Uint8Array; contentType: string };

export type AnnotationPersistenceFailure = {
  annotationId: string;
  message: string;
};

export function persistAnnotations(
  context: Pick<
    MigrationWorkerContext,
    | "db"
    | "source"
    | "contentPipeline"
    | "progressStorage"
    | "backendSentry"
    | "createFunctionDeps"
    | "progress"
    | "activity"
  >,
  {
    run,
    projection,
    resolvedTagIds,
    resolvedContentIds,
    options = {},
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
    resolvedTagIds: Map<string, string>;
    resolvedContentIds: Map<string, string>;
    options?: {
      continueOnError?: boolean;
      persistProgress?: boolean;
      retryItemIds?: ReadonlySet<string>;
    };
  },
): Effect.Effect<AnnotationPersistenceFailure[], unknown> {
  return Effect.gen(function* () {
    const tagIdsByAnnotation = new Map<string, string[]>();
    for (const relationship of projection.annotationTagRelationships) {
      const tagId = resolvedTagIds.get(relationship.tagId);
      if (!tagId) continue;
      const tagIds = tagIdsByAnnotation.get(relationship.annotationId) ?? [];
      tagIds.push(tagId);
      tagIdsByAnnotation.set(relationship.annotationId, tagIds);
    }
    const { deps, settled } = createSaveWork(context, run.destination_user_id);
    const durable = options.persistProgress === true;
    const failures: AnnotationPersistenceFailure[] = [];
    let pendingError: Error | null = null;
    if (durable) {
      yield* context.progressStorage.seedRequests(
        projection.annotations.map((annotation) => ({
          id: randomUUID(),
          user_id: run.destination_user_id,
          source: "memex-v1-migration",
          migration_run_id: run.id,
          migration_item_id: annotation.id,
          migration_item_kind: "annotation",
          original_payload: {},
          content_type: "annotation",
          overall_status: "queued",
          current_stage: "fetch",
          fetch_status: "pending",
          fetch_attempts: 0,
        })),
      );
      yield* loadRequests(context, run.id);
      for (const itemId of options.retryItemIds ?? []) {
        context.progress.itemFailures.delete(itemId);
      }
    }
    const mediaAnnotations = projection.annotations.filter(
      (annotation) =>
        annotation.images?.length &&
        resolvedContentIds.has(annotation.parentContentId),
    );
    const existingAnnotations = yield* loadUserOwnedContentIds(context, {
      userId: run.destination_user_id,
      contentIds: mediaAnnotations.map((annotation) => annotation.id),
    });
    // Create missing annotation identities before uploading their images.
    // Completion is recorded only after the final canonical relationship save.
    for (const annotation of mediaAnnotations) {
      if (existingAnnotations.has(annotation.id)) continue;
      yield* confirmRunActive(context, run.id);
      yield* saveAnnotationIdentity(annotation, deps);
    }
    yield* setRunStage(context, run.id, "v1_annotation_images");
    const uniqueImages = new Map(
      mediaAnnotations.flatMap((annotation) =>
        (annotation.images ?? []).map(
          (image) => [image.id, { image, annotation }] as const,
        ),
      ),
    );
    const imagePayload = ({
      image,
      annotation,
    }: {
      image: MemexV1AnnotationImage;
      annotation: MemexV1ProjectedAnnotation;
    }): MigrationItemPayload => ({
      data: {
        id: image.id,
        type: "image",
        asset_id: image.id,
        is_reference: true,
        created_at: Date.parse(annotation.createdAt),
        updated_at: Date.parse(annotation.updatedAt),
      },
      skipBilling: true,
      waitForEnrichment: false,
      waitForIndexing: false,
    });
    if (durable && uniqueImages.size) {
      yield* context.progressStorage.seedRequests(
        [...uniqueImages.values()].map((item) => ({
          id: randomUUID(),
          user_id: run.destination_user_id,
          source: "memex-v1-migration",
          migration_run_id: run.id,
          migration_item_id: `image:${item.image.id}`,
          migration_item_kind: "image",
          content_type: "image",
          original_payload: toCommonJson(imagePayload(item)),
          overall_status: "queued",
        })),
      );
      yield* loadRequests(context, run.id);
    }
    const imageFailures = new Map<string, string>();
    yield* mapMutationsWithConcurrencyEffect({
      items: [...uniqueImages.values()],
      concurrency: 5,
      mapper: (item) => {
        const itemId = `image:${item.image.id}`;
        const request = context.progress.requests.get(itemId);
        if (
          durable &&
          request?.migration_completed_at &&
          !request.migration_error
        )
          return Effect.void;
        const work = createSaveWork(context, run.destination_user_id);
        const storeImage = (uploadAsset: ImageAsset) =>
          attempt(() =>
            work.deps.uploadImageWorkflow(
              {
                id: item.image.id,
                bytesBase64: Buffer.from(uploadAsset.bytes).toString("base64"),
                mimeType: uploadAsset.contentType,
                skipContentEntitySave: true,
              },
              work.deps,
            ),
          ).pipe(
            Effect.andThen(
              saveMigrationItem(context, {
                run,
                itemId,
                kind: "image",
                deps: work.deps,
                durable,
                resumeProcessing: false,
                payload: imagePayload(item),
              }),
            ),
            Effect.ensuring(work.settled),
            Effect.tap(() =>
              Effect.sync(() => {
                if (!durable) return;
                context.progress.itemFailures.delete(itemId);
                checkpointItem(context, itemId, null, item.image.id);
              }),
            ),
            Effect.asVoid,
            Effect.uninterruptible,
          );
        return confirmRunActive(context, run.id).pipe(
          Effect.andThen(readImage(context, item.image, work.deps)),
          Effect.flatMap(storeImage),
          Effect.catch((error) => {
            if (error instanceof MigrationStoppedError) return Effect.void;
            if (isContentProcessingPending(error)) {
              pendingError = error;
              return Effect.void;
            }
            imageFailures.set(item.image.id, getMigrationErrorMessage(error));
            recordItemFailure(context, run, itemId, error);
            return Effect.void;
          }),
        );
      },
    });
    yield* settled;
    if (context.activity.stopped) {
      return yield* Effect.fail(context.activity.stopped);
    }
    if (durable) yield* persistProgress(context, run.id);
    if (pendingError) return yield* Effect.fail(pendingError);
    yield* setRunStage(context, run.id, "v1_annotation_relationships");
    /** Saves an annotation with its relationships. A stop waits for the end. */
    const saveAnnotation = (annotation: MemexV1ProjectedAnnotation) =>
      Effect.gen(function* () {
        const availableImages = (annotation.images ?? []).filter(
          (image) => !imageFailures.has(image.id),
        );
        const unavailableReferenceIds = new Set(
          (annotation.images ?? [])
            .filter((image) => imageFailures.has(image.id))
            .flatMap((image) => [
              image.id,
              ...(image.selectorId ? [image.selectorId] : []),
            ]),
        );
        const targetContentId = resolvedContentIds.get(
          annotation.parentContentId,
        );
        if (!targetContentId) {
          return yield* Effect.fail(
            new Error(
              `Could not resolve migrated content for annotation ${annotation.sourceId}`,
            ),
          );
        }
        const relatedContentIds = [
          targetContentId,
          ...(annotation.selector ? [annotation.selector.id] : []),
          ...availableImages.flatMap((image) => [
            image.id,
            ...(image.selectorId ? [image.selectorId] : []),
          ]),
        ];
        const selectorMetadata =
          annotation.selector?.metadata &&
          typeof annotation.selector.metadata === "object" &&
          !Array.isArray(annotation.selector.metadata)
            ? annotation.selector.metadata
            : {};
        const work = createSaveWork(context, run.destination_user_id);
        yield* saveMigrationItem(context, {
          run,
          itemId: annotation.id,
          kind: "annotation",
          deps: work.deps,
          durable,
          reprocess: Boolean(
            annotation.images?.length ||
            options.retryItemIds?.has(annotation.id),
          ),
          payload: {
            data: {
              id: annotation.id,
              type: "annotation",
              private: true,
              external_id: annotation.externalId,
              content: removeUnavailableAnnotationImageReferences(
                annotation.content as JSONContent,
                unavailableReferenceIds,
              ),
              text: annotation.text,
              tag_ids: [
                ...new Set(tagIdsByAnnotation.get(annotation.id) ?? []),
              ],
              created_at: Date.parse(annotation.createdAt),
              updated_at: Date.parse(annotation.updatedAt),
              migration_source: {
                project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
                collection: "personalAnnotation",
                source_id: annotation.sourceId,
              },
            } as ContentEntity,
            relatedContentIds,
            unsavedReferences: [
              ...(annotation.selector
                ? [
                    {
                      clientReferenceId: annotation.selector.id,
                      relationship_type: "selector" as const,
                      entity: {
                        ...selectorMetadata,
                        id: annotation.selector.id,
                        type: "selector",
                        target_id: targetContentId,
                        created_at: Date.parse(annotation.createdAt),
                        updated_at: Date.parse(annotation.updatedAt),
                        unsaved: true,
                      } as ContentEntity & {
                        unsaved: true;
                      },
                    },
                  ]
                : []),
              ...availableImages.flatMap((image) =>
                image.selectorId
                  ? [
                      {
                        clientReferenceId: image.selectorId,
                        relationship_type: "selector" as const,
                        entity: {
                          id: image.selectorId,
                          type: "selector" as const,
                          selector_type: "video_screenshot" as const,
                          target_id: targetContentId,
                          image_id: image.id,
                          start_time: image.startTime!,
                          created_at: Date.parse(annotation.createdAt),
                          updated_at: Date.parse(annotation.updatedAt),
                          unsaved: true as const,
                        },
                      },
                    ]
                  : [],
              ),
            ],
            skipBilling: true,
            waitForEnrichment: true,
            waitForIndexing: false,
          },
        }).pipe(Effect.ensuring(work.settled));
        yield* deleteStaleReferences(context, {
          annotationId: annotation.id,
          expectedTargetIds: new Set(relatedContentIds),
        });
        if (durable) {
          const request = context.progress.requests.get(annotation.id);
          if (request && annotation.images?.length)
            yield* context.progressStorage.markAnnotationImagesMapped(request);
          context.progress.completedAnnotations.add(annotation.id);
          context.progress.itemFailures.delete(annotation.id);
          checkpointItem(context, annotation.id, null, annotation.id);
        }
      }).pipe(Effect.uninterruptible);
    for (const batch of chunks(
      projection.annotations,
      MIGRATION_SAVE_CONCURRENCY,
    )) {
      yield* mapMutationsWithConcurrencyEffect({
        items: batch,
        concurrency: MIGRATION_SAVE_CONCURRENCY,
        mapper: (annotation) => {
          if (context.activity.stopped) return Effect.void;
          const hasFailedImage = annotation.images?.some((image) =>
            Boolean(
              context.progress.requests.get(`image:${image.id}`)
                ?.migration_error,
            ),
          );
          if (
            durable &&
            context.progress.completedAnnotations.has(annotation.id) &&
            (!annotation.images?.length ||
              (
                context.progress.requests.get(annotation.id)
                  ?.result_payload as {
                  annotationImageMappingVersion?: number;
                } | null
              )?.annotationImageMappingVersion === 1) &&
            !hasFailedImage
          )
            return Effect.void;
          return saveAnnotation(annotation).pipe(
            Effect.catchDefect((defect) => Effect.fail(defect)),
            Effect.catch((error) => {
              if (error instanceof MigrationStoppedError) return Effect.void;
              if (isContentProcessingPending(error)) {
                pendingError = error;
                return Effect.void;
              }
              if (durable) {
                recordItemFailure(context, run, annotation.id, error);
              }
              if (options.continueOnError) {
                failures.push({
                  annotationId: annotation.id,
                  message: getMigrationErrorMessage(error),
                });
                return Effect.void;
              }
              return durable ? Effect.void : Effect.fail(error);
            }),
          );
        },
      });
      if (context.activity.stopped) {
        return yield* Effect.fail(context.activity.stopped);
      }
      if (durable) yield* persistProgress(context, run.id);
      yield* confirmRunActive(context, run.id);
      if (pendingError) return yield* Effect.fail(pendingError);
    }
    return failures;
  });
}

function readImage(
  context: Pick<MigrationWorkerContext, "source">,
  image: MemexV1AnnotationImage,
  deps: FunctionHandlerDeps,
): Effect.Effect<ImageAsset, unknown> {
  const { sourceUrl } = image;
  return attempt((): Promise<ImageAsset> =>
    sourceUrl
      ? deps.services.images.fetchRemoteImageAsset(sourceUrl)
      : context.source.readAnnotationImage(image.sourceId),
  ).pipe(
    Effect.flatMap((asset) =>
      asset.contentType === "image/svg+xml"
        ? attempt(() => convertSvgAnnotationImageToWebp(asset))
        : Effect.succeed(asset),
    ),
  );
}

/**
 * Removes the references that an earlier save of the annotation left. A stop or
 * a failure between two parts is safe: the next import reads the rest again.
 */
export function deleteStaleReferences(
  context: Pick<MigrationWorkerContext, "db">,
  params: { annotationId: string; expectedTargetIds: Set<string> },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const references = yield* readPostgrestEffect((signal) =>
      context.db
        .from("content_entities_relationships")
        .select("target_id")
        .eq("source_id", params.annotationId)
        .eq("relationship_type", "reference")
        .abortSignal(signal),
    );
    const staleTargetIds = [
      ...new Set(
        references
          .map((relationship) => relationship.target_id?.trim())
          .filter(
            (targetId): targetId is string =>
              Boolean(targetId) && !params.expectedTargetIds.has(targetId),
          ),
      ),
    ];
    for (const batch of chunks(staleTargetIds, STALE_REFERENCES_PER_DELETE)) {
      yield* attemptWrite(async () => {
        const { error } = await context.db
          .from("content_entities_relationships")
          .delete()
          .eq("source_id", params.annotationId)
          .eq("relationship_type", "reference")
          .in("target_id", batch);
        if (error) throw error;
      });
    }
  });
}
