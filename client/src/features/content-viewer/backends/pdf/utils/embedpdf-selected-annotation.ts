import type {
  ContentEntity,
  DrawingSelectorEntity,
  ImageSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  ScrollCapability,
  ViewportCapability,
} from "@embedpdf/react-pdf-viewer";
import {
  getEmbedPdfAnnotationClientRect,
  type PdfSelectionClientRect,
} from "./embedpdf-client-rects";
import type {
  EmbedPdfAnnotationSelectionReader,
  PdfRendererContext,
  PendingEmbedPdfImageSelection,
} from "./pdf-renderer-types";
import {
  type EmbedPdfRectangleAnnotation,
  isRectLikeAnnotation,
} from "./embedpdf-annotation-kinds";
import {
  getMemexPdfSelectorTarget,
  getSelectedMemexPdfSelectorTargets,
} from "./embedpdf-selector-ids";
import { isEmbedPdfReferenceableSelector } from "./embedpdf-selector-save";
import { getHighlightColorValue } from "./pdf-highlight-colors";

type SelectedEmbedPdfSelectorColorTarget = {
  selector: ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity;
  selectorId: string;
  annotation: PdfAnnotationObject;
  colorValue: string;
};

type PdfSelectorColorMenuState = {
  documentId: string;
  rect: PdfSelectionClientRect;
  colorValue: string;
} & (
  | {
      kind: "selector";
      selectorId: string;
    }
  | {
      kind: "selection";
      selectionId: string;
    }
);

export function hasSelectedEmbedPdfAnnotations(params: {
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">;
}): boolean {
  return params.annotation.getSelectedAnnotations().length > 0;
}

export function getSelectedEmbedPdfAnnotation(
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">,
): PdfAnnotationObject | null {
  return annotation.getSelectedAnnotations()[0]?.object ?? null;
}

export function getSelectedPendingEmbedPdfImageAnnotation(params: {
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">;
  contentEntities: Record<string, ContentEntity | undefined>;
}): EmbedPdfRectangleAnnotation | null {
  const selectedAnnotation = getSelectedEmbedPdfAnnotation(params.annotation);
  if (!selectedAnnotation || !isRectLikeAnnotation(selectedAnnotation)) {
    return null;
  }

  return getMemexPdfSelectorTarget({
    annotation: selectedAnnotation,
    contentEntities: params.contentEntities,
  }) == null
    ? selectedAnnotation
    : null;
}

export function getSelectedPendingEmbedPdfAnnotation(params: {
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">;
  pendingSelections?: Map<string, PendingEmbedPdfImageSelection>;
}): PdfAnnotationObject | null {
  const selectedAnnotation = getSelectedEmbedPdfAnnotation(params.annotation);
  if (!selectedAnnotation) {
    return null;
  }

  return params.pendingSelections?.has(selectedAnnotation.id)
    ? selectedAnnotation
    : null;
}

export function getSelectedEmbedPdfSelectorColorTarget(params: {
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">;
  contentEntities: Record<string, ContentEntity | undefined>;
  context: Pick<PdfRendererContext, "globalLogic">;
}): SelectedEmbedPdfSelectorColorTarget | null {
  const selectedTargets = getSelectedMemexPdfSelectorTargets({
    annotation: params.annotation,
    contentEntities: params.contentEntities,
  });
  const selectorIds = [
    ...new Set(selectedTargets.map((target) => target.selectorId)),
  ];

  if (selectorIds.length !== 1) {
    return null;
  }

  const selectorId = selectorIds[0];
  const selectedTarget = selectedTargets.find(
    (target) => target.selectorId === selectorId,
  );
  const selector = params.contentEntities[selectorId];

  if (
    !selectedTarget ||
    !selector ||
    selector.type !== "selector" ||
    !isEmbedPdfReferenceableSelector(selector)
  ) {
    return null;
  }

  return {
    selector,
    selectorId,
    annotation: selectedTarget.annotation,
    colorValue: getHighlightColorValue({
      color: "color" in selector ? selector.color : undefined,
      userId: selector.user_id,
      context: params.context,
    }),
  };
}

export function getOpenPdfSelectorColorMenuState(params: {
  annotation: Pick<EmbedPdfAnnotationSelectionReader, "getSelectedAnnotations">;
  contentEntities: Record<string, ContentEntity | undefined>;
  context: Pick<PdfRendererContext, "globalLogic">;
  documentId: string;
  container: HTMLElement | null;
  scroll: ScrollCapability | null;
  viewport: ViewportCapability | null;
}): PdfSelectorColorMenuState | null {
  const target = getSelectedEmbedPdfSelectorColorTarget({
    annotation: params.annotation,
    contentEntities: params.contentEntities,
    context: params.context,
  });

  if (!target || !params.container || !params.scroll || !params.viewport) {
    return null;
  }

  const rect = getEmbedPdfAnnotationClientRect({
    container: params.container,
    documentId: params.documentId,
    annotation: target.annotation,
    scroll: params.scroll,
    viewport: params.viewport,
  });

  if (!rect) {
    return null;
  }

  return {
    kind: "selector",
    documentId: params.documentId,
    selectorId: target.selectorId,
    rect,
    colorValue: target.colorValue,
  };
}
