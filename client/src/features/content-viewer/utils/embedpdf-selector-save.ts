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
} from "./embedpdf-selector-building";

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

export async function saveEmbedPdfPaintedAnnotationSelector(params: {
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
  }) => void | Promise<void>;
}): Promise<
  ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity | null
> {
  if (
    getAnnotationMemexSelectorId(params.annotation) &&
    !params.allowMemexSelectorId
  ) {
    return null;
  }
  if (!isPaintedPdfAnnotation(params.annotation)) {
    return null;
  }

  const targetContentId = getPdfSelectorTargetContentId(
    params.resolvedDocument.entity,
  );
  await Promise.resolve();
  const appearancePatch =
    params.getAppearancePatch?.() ?? params.appearancePatch;
  const annotation = applyEmbedPdfAnnotationAppearancePatch(
    params.annotation,
    appearancePatch,
  );
  const annotations = (params.annotations ?? [params.annotation]).map(
    (annotation) =>
      applyEmbedPdfAnnotationAppearancePatch(annotation, appearancePatch),
  );
  const selectors = nativeAnnotationToSelectors(annotation);
  const selectorsWithText =
    params.text &&
    isTextMarkupAnnotation(annotation) &&
    !selectors.some((selector) => selector.type === "TextQuoteSelector")
      ? [
          {
            type: "TextQuoteSelector" as const,
            exact: params.text,
          },
          ...selectors,
        ]
      : selectors;
  const existingEntity =
    params.context.globalLogic.state.contentEntities?.[annotation.id];
  const shouldUpdateExistingSelector =
    existingEntity?.type === "selector" &&
    (existingEntity.selector_type === "image" ||
      existingEntity.selector_type === "drawing" ||
      existingEntity.selector_type === "text_selector");

  let selector:
    ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity;
  let imageEntity: ImageContentEntity | null = null;
  let snapshot: EmbedPdfImageSnapshot | null = null;

  if (isRectLikeAnnotation(annotation)) {
    if (!params.render) {
      throw new Error("EmbedPDF render plugin is unavailable");
    }
    const builtSelector = await buildImageSelectorFromEmbedPdfRectangle({
      annotation,
      render: params.render,
      documentId: params.documentId,
      context: params.context,
      resolvedDocument: params.resolvedDocument,
      targetContentId,
      selectors,
    });
    selector = builtSelector.selector;
    imageEntity = builtSelector.imageEntity;
    snapshot = builtSelector.snapshot;
  } else if (isTextMarkupAnnotation(annotation)) {
    selector = buildTextSelectorFromEmbedPdfAnnotations({
      annotations,
      context: params.context,
      resolvedDocument: params.resolvedDocument,
      targetContentId,
      text: params.text,
    });
  } else {
    selector = buildDrawingSelectorFromEmbedPdfAnnotation({
      annotation,
      context: params.context,
      resolvedDocument: params.resolvedDocument,
      targetContentId,
      selectors,
    });
  }

  if (params.onOptimisticSelector) {
    await params.onOptimisticSelector({
      selector: {
        ...selector,
        unsaved: true,
      },
      imageEntity,
    });
  }

  if (params.skipPersistence) {
    return selector;
  }

  const { globalLogic } = params.context;
  const rectangleEntities = imageEntity ? [selector, imageEntity] : [];
  const previousEntities = globalLogic.state.contentEntities;
  globalLogic.addContentEntitiesToCache(rectangleEntities);
  const optimisticEntities = globalLogic.state.contentEntities;

  let savedEntity: ContentEntity | undefined;
  try {
    const unsavedPdfReference = await runBoundaryEffect(
      buildPdfUnsavedReference({
        entity: params.resolvedDocument.entity,
        document: params.resolvedDocument.document,
        sourceUrl: params.resolvedDocument.sourceUrl,
        uploadPdfSourceForIngestion:
          params.context.bgModules.pageInteractions.uploadPdfSourceForIngestion,
      }),
    );
    if (snapshot && imageEntity) {
      // Wait for the local outbox commit. The background module sends
      // the image independently of the selector save.
      await stagePdfImageSnapshot({
        context: params.context,
        imageId: imageEntity.id,
        snapshot,
        sourceUrl: params.resolvedDocument.sourceUrl,
        sourceTitle: params.resolvedDocument.entity.title,
      });
    }

    if (shouldUpdateExistingSelector) {
      await params.context.bgModules.pageInteractions.updateSelector({
        selector,
      });
    } else {
      savedEntity =
        await params.context.bgModules.pageInteractions.saveContentEntity({
          data: selector,
          ...(unsavedPdfReference
            ? { unsavedReferences: [unsavedPdfReference] }
            : {}),
          sourceContentId: targetContentId,
        });
    }
  } catch (error) {
    for (const { id } of rectangleEntities) {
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
    throw error;
  }

  let persistedSelector = selector;
  if (savedEntity) {
    const savedRelatedEntities =
      (
        savedEntity as ContentEntity & {
          entities?: ContentEntity[];
        }
      ).entities ?? [];
    const savedRelatedSelector =
      savedRelatedEntities.find(
        (
          entity,
        ): entity is
          ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity =>
          entity.id === selector.id && isEmbedPdfReferenceableSelector(entity),
      ) ?? null;
    if (savedRelatedSelector) {
      persistedSelector = savedRelatedSelector;
    } else if (isEmbedPdfReferenceableSelector(savedEntity)) {
      persistedSelector = stripRelatedEntitiesPayload(savedEntity);
    }
    params.context.globalLogic.addContentEntitiesToCache([
      ...savedRelatedEntities,
    ]);
  }

  cacheEmbedPdfSelectorReference({
    selector: persistedSelector,
    imageEntity,
    context: params.context,
  });
  return persistedSelector;
}
