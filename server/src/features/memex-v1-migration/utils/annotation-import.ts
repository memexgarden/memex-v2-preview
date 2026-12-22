import { randomUUID } from "node:crypto";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { JSONContent } from "@app/common/types/tiptap-json-content";
import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import { mapWithConcurrency } from "../../core/utils/map-with-concurrency";
import { toCommonJson } from "../../core/utils/to-common-json";
import { uploadImage } from "../../images/handlers/upload-image";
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
  MigrationLeaseLostError,
  renewLease,
  updateRun,
} from "./migration-lease";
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
import { convertSvgAnnotationImageToWebp } from "./svg-annotation-image-conversion";
import { loadUserOwnedContentIds } from "./user-owned-content-ids";

export type AnnotationPersistenceFailure = {
  annotationId: string;
  message: string;
};

export async function persistAnnotations(
  context: Pick<
    MigrationWorkerContext,
    | "db"
    | "source"
    | "progressStorage"
    | "backendSentry"
    | "createFunctionDeps"
    | "progress"
    | "lease"
  >,
  {
    run,
    projection,
    resolvedTagIds,
    resolvedContentIds,
    workerId,
    options = {},
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
    resolvedTagIds: Map<string, string>;
    resolvedContentIds: Map<string, string>;
    workerId: string | null;
    options?: {
      continueOnError?: boolean;
      persistProgress?: boolean;
      retryItemIds?: ReadonlySet<string>;
    };
  },
): Promise<AnnotationPersistenceFailure[]> {
  const tagIdsByAnnotation = new Map<string, string[]>();
  for (const relationship of projection.annotationTagRelationships) {
    const tagId = resolvedTagIds.get(relationship.tagId);
    if (!tagId) continue;
    const tagIds = tagIdsByAnnotation.get(relationship.annotationId) ?? [];
    tagIds.push(tagId);
    tagIdsByAnnotation.set(relationship.annotationId, tagIds);
  }
  const deps = context.createFunctionDeps(run.destination_user_id);
  const durable = Boolean(workerId || options.persistProgress);
  const failures: AnnotationPersistenceFailure[] = [];
  let pendingError: Error | null = null;
  if (durable) {
    await context.progressStorage.seedRequests(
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
      workerId ?? undefined,
    );
    await runBoundaryEffect(loadRequests(context, run.id));
    for (const itemId of options.retryItemIds ?? []) {
      context.progress.itemFailures.delete(itemId);
    }
  }
  const mediaAnnotations = projection.annotations.filter(
    (annotation) =>
      annotation.images?.length &&
      resolvedContentIds.has(annotation.parentContentId),
  );
  const existingAnnotations = await loadUserOwnedContentIds(context, {
    userId: run.destination_user_id,
    contentIds: mediaAnnotations.map((annotation) => annotation.id),
  });
  // Create missing annotation identities before uploading their images.
  // Completion is recorded only after the final canonical relationship save.
  for (const annotation of mediaAnnotations) {
    if (existingAnnotations.has(annotation.id)) continue;
    await renewLease(context, run.id, workerId);
    await saveAnnotationIdentity(annotation, deps);
  }
  if (workerId)
    await updateRun(context, run.id, { stage: "v1_annotation_images" });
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
    await context.progressStorage.seedRequests(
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
      workerId ?? undefined,
    );
    await runBoundaryEffect(loadRequests(context, run.id));
  }
  const imageFailures = new Map<string, string>();
  await mapWithConcurrency({
    items: [...uniqueImages.values()],
    concurrency: 5,
    mapper: async (item) => {
      const itemId = `image:${item.image.id}`;
      const request = context.progress.requests.get(itemId);
      if (
        durable &&
        request?.migration_completed_at &&
        !request.migration_error
      )
        return;
      try {
        await renewLease(context, run.id, workerId);
        const asset = item.image.sourceUrl
          ? await deps.services.images.fetchRemoteImageAsset(
              item.image.sourceUrl,
            )
          : await context.source.readAnnotationImage(item.image.sourceId);
        const uploadAsset =
          asset.contentType === "image/svg+xml"
            ? await convertSvgAnnotationImageToWebp(asset)
            : asset;
        await uploadImage(
          {
            id: item.image.id,
            bytesBase64: Buffer.from(uploadAsset.bytes).toString("base64"),
            mimeType: uploadAsset.contentType,
            skipContentEntitySave: true,
          },
          deps,
        );
        await saveMigrationItem(context, {
          run,
          itemId,
          kind: "image",
          deps,
          durable,
          waitForExistingProcessing: false,
          payload: imagePayload(item),
        });
        if (durable) {
          context.progress.itemFailures.delete(itemId);
          checkpointItem(context, itemId, null, item.image.id);
        }
      } catch (error) {
        if (error instanceof MigrationLeaseLostError) {
          context.lease.error = error;
          return;
        }
        if (isContentProcessingPending(error)) {
          pendingError = error;
          return;
        }
        const message = getMigrationErrorMessage(error);
        imageFailures.set(item.image.id, message);
        recordItemFailure(context, run, itemId, error);
      }
    },
  });
  if (context.lease.error) throw context.lease.error;
  if (durable) await persistProgress(context, run.id);
  if (pendingError) throw pendingError;
  if (workerId)
    await updateRun(context, run.id, {
      stage: "v1_annotation_relationships",
    });
  for (const batch of chunks(
    projection.annotations,
    MIGRATION_SAVE_CONCURRENCY,
  )) {
    await mapWithConcurrency({
      items: batch,
      concurrency: MIGRATION_SAVE_CONCURRENCY,
      mapper: async (annotation) => {
        if (context.lease.error) return;
        const hasFailedImage = annotation.images?.some((image) =>
          Boolean(
            context.progress.requests.get(`image:${image.id}`)?.migration_error,
          ),
        );
        if (
          durable &&
          context.progress.completedAnnotations.has(annotation.id) &&
          (!annotation.images?.length ||
            (
              context.progress.requests.get(annotation.id)?.result_payload as {
                annotationImageMappingVersion?: number;
              } | null
            )?.annotationImageMappingVersion === 1) &&
          !hasFailedImage
        )
          return;
        try {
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
            throw new Error(
              `Could not resolve migrated content for annotation ${annotation.sourceId}`,
            );
          }
          const selectorMetadata =
            annotation.selector?.metadata &&
            typeof annotation.selector.metadata === "object" &&
            !Array.isArray(annotation.selector.metadata)
              ? annotation.selector.metadata
              : {};
          await saveMigrationItem(context, {
            run,
            itemId: annotation.id,
            kind: "annotation",
            deps,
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
              relatedContentIds: [
                targetContentId,
                ...(annotation.selector ? [annotation.selector.id] : []),
                ...availableImages.flatMap((image) => [
                  image.id,
                  ...(image.selectorId ? [image.selectorId] : []),
                ]),
              ],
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
          });
          const expectedReferenceTargetIds = new Set([
            targetContentId,
            ...(annotation.selector ? [annotation.selector.id] : []),
            ...availableImages.flatMap((image) => [
              image.id,
              ...(image.selectorId ? [image.selectorId] : []),
            ]),
          ]);
          const { data: outgoingReferences, error: readError } =
            await context.db
              .from("content_entities_relationships")
              .select("target_id")
              .eq("source_id", annotation.id)
              .eq("relationship_type", "reference");
          if (readError) throw readError;
          const staleTargetIds = [
            ...new Set(
              (outgoingReferences ?? [])
                .map((relationship) => relationship.target_id?.trim())
                .filter(
                  (targetId): targetId is string =>
                    Boolean(targetId) &&
                    !expectedReferenceTargetIds.has(targetId),
                ),
            ),
          ];
          if (staleTargetIds.length > 0) {
            const { error: deleteError } = await context.db
              .from("content_entities_relationships")
              .delete()
              .eq("source_id", annotation.id)
              .eq("relationship_type", "reference")
              .in("target_id", staleTargetIds);
            if (deleteError) throw deleteError;
          }
          if (durable) {
            const request = context.progress.requests.get(annotation.id);
            if (request && annotation.images?.length)
              await context.progressStorage.markAnnotationImagesMapped(request);
            context.progress.completedAnnotations.add(annotation.id);
            context.progress.itemFailures.delete(annotation.id);
            checkpointItem(context, annotation.id, null, annotation.id);
          }
        } catch (error) {
          if (error instanceof MigrationLeaseLostError) {
            context.lease.error = error;
            return;
          }
          if (isContentProcessingPending(error)) {
            pendingError = error;
            return;
          }
          if (durable) {
            recordItemFailure(context, run, annotation.id, error);
          }
          if (options.continueOnError) {
            failures.push({
              annotationId: annotation.id,
              message: getMigrationErrorMessage(error),
            });
          } else if (!durable) {
            throw error;
          }
        }
      },
    });
    if (context.lease.error) throw context.lease.error;
    if (durable) await persistProgress(context, run.id);
    await renewLease(context, run.id, workerId);
    if (pendingError) throw pendingError;
  }
  return failures;
}
