import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { AnnotationCapability } from "@embedpdf/react-pdf-viewer";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  EmbedPdfAnnotationSelectionReader,
  PdfDocumentRendererProps,
  PdfRendererContext,
} from "./pdf-renderer-types";
import {
  getFocusedPdfSelectorColor,
  getHighlightColorValue,
} from "./pdf-highlight-colors";
import {
  getAnnotationMemexSelectorId,
  getPdfAnnotationSelectorId,
  getSelectedMemexPdfSelectorTargets,
} from "./embedpdf-selector-ids";
import { buildEmbedPdfAnnotationColorPatch } from "./embedpdf-annotation-appearance";
import type { PdfTextMarkupStyle } from "../../../types";
import {
  getPdfTextMarkupSubtype,
  isTextMarkupAnnotation,
} from "./embedpdf-annotation-kinds";

export function syncFocusedEmbedPdfSelectorColors(params: {
  annotation: EmbedPdfAnnotationSelectionReader;
  previousFocusedSelectorIds: Set<string>;
  nextFocusedSelectorIds: Set<string>;
  contentEntities: Record<string, ContentEntity | undefined>;
  context: Pick<PdfRendererContext, "globalLogic">;
  colorUtils: PdfDocumentRendererProps["context"]["uiCapabilities"]["annotations"]["colorUtils"];
}): void {
  const selectorIdsToReset = [...params.previousFocusedSelectorIds].filter(
    (selectorId) => !params.nextFocusedSelectorIds.has(selectorId),
  );
  const selectorIdsToFocus = [...params.nextFocusedSelectorIds].filter(
    (selectorId) => !params.previousFocusedSelectorIds.has(selectorId),
  );

  for (const selectorId of selectorIdsToReset) {
    const selector = params.contentEntities[selectorId];
    if (selector?.type !== "selector") {
      continue;
    }
    const colorId = "color" in selector ? selector.color : undefined;
    updateEmbedPdfSelectorAnnotationsColor({
      annotation: params.annotation,
      selectorId,
      color: getHighlightColorValue({
        color: colorId,
        userId: selector.user_id,
        context: params.context,
      }),
    });
  }

  for (const selectorId of selectorIdsToFocus) {
    const selector = params.contentEntities[selectorId];
    if (selector?.type !== "selector") {
      continue;
    }
    const colorId = "color" in selector ? selector.color : undefined;
    updateEmbedPdfSelectorAnnotationsColor({
      annotation: params.annotation,
      selectorId,
      color: getFocusedPdfSelectorColor({
        colorValue: getHighlightColorValue({
          color: colorId,
          userId: selector.user_id,
          context: params.context,
        }),
        colorUtils: params.colorUtils,
      }),
    });
  }
}

export function syncEmbedPdfAnnotationMemexSelectorIds(params: {
  annotation: Pick<AnnotationCapability, "forDocument">;
  documentId: string;
  annotations: PdfAnnotationObject[];
  selectorId: string;
}): void {
  const patches = params.annotations
    .filter(
      (annotation) =>
        getAnnotationMemexSelectorId(annotation) !== params.selectorId,
    )
    .map((annotation) => ({
      pageIndex: annotation.pageIndex,
      id: annotation.id,
      patch: {
        custom: {
          ...(annotation.custom != null && typeof annotation.custom === "object"
            ? annotation.custom
            : {}),
          memexSelectorId: params.selectorId,
        },
      } satisfies Partial<PdfAnnotationObject>,
    }));

  if (patches.length === 0) {
    return;
  }

  params.annotation.forDocument(params.documentId).updateAnnotations(patches);
}

export function updateEmbedPdfSelectorAnnotationsColor(params: {
  annotation: EmbedPdfAnnotationSelectionReader;
  selectorId: string;
  color: string;
}): boolean {
  const annotationsToUpdate = params.annotation
    .getAnnotations()
    .filter(
      (trackedAnnotation) =>
        getPdfAnnotationSelectorId(trackedAnnotation.object) ===
        params.selectorId,
    )
    .map((trackedAnnotation) => ({
      pageIndex: trackedAnnotation.object.pageIndex,
      id: trackedAnnotation.object.id,
      patch: buildEmbedPdfAnnotationColorPatch(
        trackedAnnotation.object,
        params.color,
      ),
    }))
    .filter((annotation) => Object.keys(annotation.patch).length > 0);

  if (annotationsToUpdate.length === 0) {
    return false;
  }

  params.annotation.updateAnnotations(annotationsToUpdate);
  return true;
}

export function updateSelectedEmbedPdfSelectorAnnotationsColor(params: {
  annotation: EmbedPdfAnnotationSelectionReader;
  contentEntities: Record<string, ContentEntity | undefined>;
  selectorId: string;
  color: string;
}): boolean {
  const annotationsToUpdate = getSelectedMemexPdfSelectorTargets({
    annotation: params.annotation,
    contentEntities: params.contentEntities,
  })
    .filter((target) => target.selectorId === params.selectorId)
    .map((target) => ({
      pageIndex: target.annotation.pageIndex,
      id: target.annotation.id,
      patch: buildEmbedPdfAnnotationColorPatch(target.annotation, params.color),
    }))
    .filter((annotation) => Object.keys(annotation.patch).length > 0);

  if (annotationsToUpdate.length === 0) {
    return false;
  }

  params.annotation.updateAnnotations(annotationsToUpdate);
  return true;
}

export function updateSelectedEmbedPdfTextMarkupStyle(params: {
  annotation: EmbedPdfAnnotationSelectionReader;
  style: PdfTextMarkupStyle;
}): boolean {
  const selectedTextMarkups = params.annotation
    .getSelectedAnnotations()
    .map((trackedAnnotation) => trackedAnnotation.object)
    .filter(isTextMarkupAnnotation);

  if (selectedTextMarkups.length === 0) {
    return false;
  }

  const nextType = getPdfTextMarkupSubtype(params.style);
  const annotationUpdates = selectedTextMarkups
    .filter((annotation) => annotation.type !== nextType)
    .map((annotation) => ({
      pageIndex: annotation.pageIndex,
      id: annotation.id,
      patch: {
        type: nextType,
      } as Partial<PdfAnnotationObject>,
    }));

  if (annotationUpdates.length === 0) {
    return true;
  }

  params.annotation.updateAnnotations(annotationUpdates);
  return true;
}

export function deleteEmbedPdfSelectorAnnotations(params: {
  annotation: EmbedPdfAnnotationSelectionReader;
  selectorId: string;
}): boolean {
  const existingAnnotations = params.annotation
    .getAnnotations()
    .filter(
      (trackedAnnotation) =>
        getPdfAnnotationSelectorId(trackedAnnotation.object) ===
        params.selectorId,
    );
  if (existingAnnotations.length === 0) {
    return false;
  }

  params.annotation.deleteAnnotations(
    existingAnnotations.map((trackedAnnotation) => ({
      pageIndex: trackedAnnotation.object.pageIndex,
      id: trackedAnnotation.object.id,
    })),
  );

  return true;
}
