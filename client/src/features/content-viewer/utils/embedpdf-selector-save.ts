import {
  type ContentEntity,
  type DrawingSelectorEntity,
  type ImageContentEntity,
  type ImageSelectorEntity,
  type TextSelectorEntity,
  toContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  PdfDocumentRendererProps,
  PdfRendererContext,
  PendingEmbedPdfAnnotationAppearancePatch,
  PendingEmbedPdfNativeTextSelectionAction,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import { getAnnotationMemexSelectorId } from "./embedpdf-selector-ids";
import {
  isPaintedPdfAnnotation,
  isRectLikeAnnotation,
  isTextMarkupAnnotation,
} from "./embedpdf-annotation-kinds";
import {
  buildPdfUnsavedReference,
  getPdfSelectorTargetContentId,
} from "./unsaved-reference";
import { applyEmbedPdfAnnotationAppearancePatch } from "./embedpdf-annotation-appearance";
import { nativeAnnotationToSelectors } from "./embedpdf-annotations";
import {
  type EmbedPdfImageSnapshot,
  stagePdfImageSnapshot,
} from "./pdf-area-snapshot";
import {
  buildDrawingSelectorFromEmbedPdfAnnotation,
  buildImageSelectorFromEmbedPdfRectangle,
  buildTextSelectorFromEmbedPdfAnnotations,
  getPdfAnnotationSelectorIdForPersistence,
} from "./embedpdf-selector-building";
import { submitSelectorWrite } from "@/features/core/utils/selector-write-order";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export function cacheEmbedPdfSelectorReference(params: {
  selector: PersistedEmbedPdfSelector;
  imageEntity?: ImageContentEntity | null;
  context: Pick<PdfRendererContext, "globalLogic">;
}): void {
  params.context.globalLogic.addContentEntitiesToCache(
    params.imageEntity
      ? [params.selector, params.imageEntity]
      : [params.selector],
  );
  params.context.globalLogic.mergeReferencesByContentEntityId({
    [params.selector.target_id]: {
      contentEntityIds: toContentEntityReferences([params.selector.id]),
      tagIds: [],
    },
  });
}

export function isEmbedPdfReferenceableSelector(
  entity: ContentEntity,
): entity is ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity {
  return (
    entity.type === "selector" &&
    (entity.selector_type === "image" ||
      entity.selector_type === "drawing" ||
      entity.selector_type === "text_selector")
  );
}

function stripRelatedEntitiesPayload<
  TSelector extends
    ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity,
>(selector: TSelector): TSelector {
  const { entities: _entities, ...cleanSelector } = selector as TSelector & {
    entities?: ContentEntity[];
  };
  return cleanSelector as TSelector;
}

export function shouldPersistEmbedPdfAnnotationEvent(event: {
  type: string;
  committed?: boolean;
  annotation?: PdfAnnotationObject;
}): boolean {
  return (
    (event.type === "create" || event.type === "update") &&
    event.committed === true &&
    !!event.annotation &&
    !getAnnotationMemexSelectorId(event.annotation) &&
    isPaintedPdfAnnotation(event.annotation)
  );
}

export function shouldConfirmEmbedPdfAnnotationBeforePersistence(params: {
  annotation: PdfAnnotationObject;
  documentId: string;
  confirmTextMarkupAnnotations?: boolean;
  pendingNativeTextSelectionAction?: PendingEmbedPdfNativeTextSelectionAction | null;
  existingEntity?: ContentEntity;
}): boolean {
  if (isRectLikeAnnotation(params.annotation)) {
    return !(
      params.existingEntity?.type === "selector" &&
      params.existingEntity.selector_type === "image"
    );
  }

  if (
    !params.confirmTextMarkupAnnotations ||
    !isTextMarkupAnnotation(params.annotation) ||
    params.pendingNativeTextSelectionAction?.documentId === params.documentId
  ) {
    return false;
  }

  return !(
    params.existingEntity?.type === "selector" &&
    params.existingEntity.selector_type === "text_selector"
  );
}

type SelectorSaveParams = {
  annotation: PdfAnnotationObject;
  annotations?: PdfAnnotationObject[];
  render: RenderCapability | null;
  documentId: string;
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  text?: string;
  allowMemexSelectorId?: boolean;
  appearancePatch?: PendingEmbedPdfAnnotationAppearancePatch;
  getAppearancePatch?: () =>
    PendingEmbedPdfAnnotationAppearancePatch | undefined;
  skipPersistence?: boolean;
  onOptimisticSelector?: (params: {
    selector: PersistedEmbedPdfSelector & { unsaved: true };
    imageEntity: ImageContentEntity | null;
  }) => Effect.Effect<void, unknown>;
};

type BuiltSelector = {
  selector: PersistedEmbedPdfSelector;
  imageEntity: ImageContentEntity | null;
  snapshot: EmbedPdfImageSnapshot | null;
  changedFields: string[];
};

function buildSelectorOfAnnotation(
  params: SelectorSaveParams,
  targetContentId: string,
): Effect.Effect<BuiltSelector, unknown> {
  return Effect.gen(function* () {
    const appearancePatch =
      params.getAppearancePatch?.() ?? params.appearancePatch;
    const colorFields = appearancePatch?.color != null ? ["color"] : [];
    const annotation = applyEmbedPdfAnnotationAppearancePatch(
      params.annotation,
      appearancePatch,
    );
    const annotations = (params.annotations ?? [params.annotation]).map(
      (annotation) =>
        applyEmbedPdfAnnotationAppearancePatch(annotation, appearancePatch),
    );
    const selectors = nativeAnnotationToSelectors(annotation);

    if (isRectLikeAnnotation(annotation)) {
      if (!params.render) {
        return yield* Effect.fail(
          new Error("EmbedPDF render plugin is unavailable"),
        );
      }
      const image = yield* buildImageSelectorFromEmbedPdfRectangle({
        annotation,
        render: params.render,
        documentId: params.documentId,
        context: params.context,
        resolvedDocument: params.resolvedDocument,
        targetContentId,
        selectors,
      });
      return {
        ...image,
        changedFields: [
          "position",
          "pageStart",
          "pageEnd",
          "image_id",
          ...colorFields,
        ],
      };
    }
    if (isTextMarkupAnnotation(annotation)) {
      return {
        changedFields: ["position", "page_number", ...colorFields],
        selector: buildTextSelectorFromEmbedPdfAnnotations({
          annotations,
          context: params.context,
          resolvedDocument: params.resolvedDocument,
          targetContentId,
          text: params.text,
        }),
        imageEntity: null,
        snapshot: null,
      };
    }
    return {
      changedFields: [
        "position",
        "pageStart",
        "pageEnd",
        "drawing",
        ...colorFields,
      ],
      selector: buildDrawingSelectorFromEmbedPdfAnnotation({
        annotation,
        context: params.context,
        resolvedDocument: params.resolvedDocument,
        targetContentId,
        selectors,
      }),
      imageEntity: null,
      snapshot: null,
    };
  });
}

/** Sends the selector and its image. Resolves the entity of a new selector. */
function sendSelector(
  params: SelectorSaveParams & {
    targetContentId: string;
    userId: string | undefined;
    isStored: boolean;
    isSameAccount: () => boolean;
  },
  { selector, imageEntity, snapshot, changedFields }: BuiltSelector,
): Effect.Effect<ContentEntity | undefined, unknown> {
  const { context, resolvedDocument } = params;
  const { pageInteractions } = context.bgModules;
  return Effect.gen(function* () {
    const unsavedPdfReference = yield* buildPdfUnsavedReference({
      entity: resolvedDocument.entity,
      document: resolvedDocument.document,
      sourceUrl: resolvedDocument.sourceUrl,
      uploadPdfSourceForIngestion: pageInteractions.uploadPdfSourceForIngestion,
      expectedUserId: params.userId,
    });
    if (snapshot && imageEntity) {
      // Wait for the local outbox commit. The background module sends
      // the image independently of the selector save.
      yield* stagePdfImageSnapshot({
        context,
        imageId: imageEntity.id,
        snapshot,
        sourceUrl: resolvedDocument.sourceUrl,
        sourceTitle: resolvedDocument.entity.title,
        userId: params.userId,
        isSameAccount: params.isSameAccount,
      });
    }

    if (params.isStored) {
      yield* attempt(() =>
        pageInteractions.updateSelector({
          selector,
          changedFields,
          expectedUserId: params.userId,
        }),
      );
      return undefined;
    }
    return yield* attempt(() =>
      pageInteractions.saveContentEntity({
        data: selector,
        ...(unsavedPdfReference
          ? { unsavedReferences: [unsavedPdfReference] }
          : {}),
        sourceContentId: params.targetContentId,
        ...(params.userId !== undefined && { expectedUserId: params.userId }),
      }),
    );
  });
}

/** Shows a rectangle before its save ends. Returns the undo for a failure. */
function cacheOptimisticEntities(
  { globalLogic }: Pick<PdfRendererContext, "globalLogic">,
  entities: ContentEntity[],
): () => void {
  const previousEntities = globalLogic.state.contentEntities;
  globalLogic.addContentEntitiesToCache(entities);
  const optimisticEntities = globalLogic.state.contentEntities;
  return () => {
    for (const { id } of entities) {
      const previousEntity = previousEntities[id];
      const optimisticEntity = optimisticEntities[id];
      if (
        optimisticEntity === previousEntity ||
        globalLogic.state.contentEntities[id] !== optimisticEntity
      ) {
        continue;
      }
      if (previousEntity) {
        globalLogic.addContentEntitiesToCache([previousEntity]);
      } else {
        globalLogic.removeViewerSelectorFromCache(id);
      }
    }
  };
}

/**
 * Saves the selector of a painted annotation. The save finishes after the
 * viewer closes. Resolves `null` when there is nothing to save, or when the
 * account changed during the update of a stored selector. The background
 * refuses a new selector then, so its save rejects.
 */
export function saveEmbedPdfPaintedAnnotationSelector(
  params: SelectorSaveParams,
): Promise<PersistedEmbedPdfSelector | null> {
  const { annotation, context } = params;
  const { globalLogic } = context;
  if (
    (getAnnotationMemexSelectorId(annotation) &&
      !params.allowMemexSelectorId) ||
    !isPaintedPdfAnnotation(annotation)
  ) {
    return Promise.resolve(null);
  }
  const userId = globalLogic.state.user?.id;
  const selectorId = getPdfAnnotationSelectorIdForPersistence(annotation);
  const cachedSelector = globalLogic.state.contentEntities[selectorId];

  return runBoundaryEffect(
    submitSelectorWrite({
      globalLogic,
      selectorId,
      userId,
      stored:
        cachedSelector && isEmbedPdfReferenceableSelector(cachedSelector)
          ? cachedSelector
          : undefined,
      write: ({ writes, isNewest, isSameAccount }) =>
        Effect.gen(function* () {
          const targetContentId = getPdfSelectorTargetContentId(
            params.resolvedDocument.entity,
          );
          // A color of the same click must be in the patch.
          yield* Effect.promise(() => Promise.resolve());
          const existingEntity =
            globalLogic.state.contentEntities?.[annotation.id];
          const isStored =
            existingEntity != null &&
            isEmbedPdfReferenceableSelector(existingEntity);
          const built = yield* buildSelectorOfAnnotation(
            params,
            targetContentId,
          );
          const { selector, imageEntity } = built;

          const { onOptimisticSelector } = params;
          if (onOptimisticSelector) {
            yield* onOptimisticSelector({
              selector: { ...selector, unsaved: true },
              imageEntity,
            });
          }
          if (params.skipPersistence) {
            // The note of `onOptimisticSelector` stored it.
            writes.stored = selector;
            return selector;
          }

          const undoOptimisticEntities = cacheOptimisticEntities(
            context,
            imageEntity ? [...(isNewest() ? [selector] : []), imageEntity] : [],
          );
          const savedEntity = yield* sendSelector(
            { ...params, targetContentId, userId, isStored, isSameAccount },
            built,
          ).pipe(Effect.tapError(() => Effect.sync(undoOptimisticEntities)));

          const relatedEntities =
            (savedEntity as { entities?: ContentEntity[] } | undefined)
              ?.entities ?? [];
          const relatedSelector = relatedEntities.find(
            (entity): entity is PersistedEmbedPdfSelector =>
              entity.id === selector.id &&
              isEmbedPdfReferenceableSelector(entity),
          );
          const persistedSelector =
            relatedSelector ??
            (savedEntity && isEmbedPdfReferenceableSelector(savedEntity)
              ? stripRelatedEntitiesPayload(savedEntity)
              : selector);
          writes.stored = persistedSelector;
          writes.rebuilt = true;
          if (!isSameAccount()) {
            return null;
          }
          globalLogic.addContentEntitiesToCache(
            relatedEntities.filter((entity) => entity.id !== selector.id),
          );
          // A later color stays, and a later delete keeps the selector away.
          const shownSelector = isNewest()
            ? persistedSelector
            : globalLogic.state.contentEntities[selector.id];
          if (shownSelector && isEmbedPdfReferenceableSelector(shownSelector)) {
            cacheEmbedPdfSelectorReference({
              selector: shownSelector,
              imageEntity,
              context,
            });
          }
          return persistedSelector;
        }),
    }),
  );
}
