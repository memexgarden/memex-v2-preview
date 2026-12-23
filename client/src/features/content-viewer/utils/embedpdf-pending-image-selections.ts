import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  AnnotationCapability,
  ScrollCapability,
  ViewportCapability,
} from "@embedpdf/react-pdf-viewer";
import type {
  PdfDocumentRendererProps,
  PdfRendererContext,
  PendingEmbedPdfImageSelection,
} from "./pdf-renderer-types";
import {
  getEmbedPdfAnnotationClientRect,
  type PdfSelectionClientRect,
} from "./embedpdf-client-rects";

type PdfImageSelectionTarget = {
  targetElement: HTMLElement;
  cleanup?: () => void;
};

export function markPdfImageSelectionSaved(
  selection: PdfImageSelectionTarget,
  selectorId: string,
): void {
  selection.targetElement.dataset.selectorId = selectorId;
  delete selection.targetElement.dataset.pendingSelectionId;
  delete selection.targetElement.dataset.saveState;
  selection.cleanup?.();
}

export function markPdfImageSelectionSaveFailed(
  selection: PdfImageSelectionTarget,
): void {
  selection.targetElement.dataset.saveState = "error";
}

export function updatePendingEmbedPdfImageSelection(params: {
  pendingSelections: Map<string, PendingEmbedPdfImageSelection>;
  annotation: PdfAnnotationObject;
  documentId: string;
  annotationScope: {
    selectAnnotation(pageIndex: number, annotationId: string): void;
  };
  rect: PdfSelectionClientRect | null;
  container: HTMLElement | null;
  scroll: ScrollCapability | null;
  viewport: ViewportCapability | null;
  context: Pick<PdfRendererContext, "events">;
}): void {
  const selectionId = params.annotation.id;
  const isExistingSelection = params.pendingSelections.has(selectionId);
  const existingSelection = params.pendingSelections.get(selectionId);
  const selection: PendingEmbedPdfImageSelection = {
    selectionId,
    documentId: params.documentId,
    annotation: params.annotation,
    hasBeenSelected: existingSelection?.hasBeenSelected,
  };
  params.pendingSelections.set(selectionId, selection);

  if (!isExistingSelection) {
    params.annotationScope.selectAnnotation(
      params.annotation.pageIndex,
      params.annotation.id,
    );
  }

  if (!params.rect) {
    return;
  }

  params.context.events.emitDetached({
    type: isExistingSelection
      ? "pdfImageSelectionMoved"
      : "pdfImageSelectionStarted",
    selectionId,
    rect: params.rect,
    getLiveRect: () =>
      params.container && params.scroll && params.viewport
        ? getEmbedPdfAnnotationClientRect({
            container: params.container,
            documentId: params.documentId,
            annotation: params.annotation,
            scroll: params.scroll,
            viewport: params.viewport,
          })
        : null,
    contextElement: params.container,
  });
}

export function dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection(params: {
  pendingSelections: Map<string, PendingEmbedPdfImageSelection>;
  selectedUids: string[];
  annotation: Pick<AnnotationCapability, "forDocument">;
  documentId: string;
  events: PdfDocumentRendererProps["context"]["events"];
}): void {
  const selectedUidSet = new Set(params.selectedUids);

  for (const pendingSelection of params.pendingSelections.values()) {
    if (pendingSelection.documentId !== params.documentId) {
      continue;
    }

    if (selectedUidSet.has(pendingSelection.annotation.id)) {
      pendingSelection.hasBeenSelected = true;
      continue;
    }

    if (!pendingSelection.hasBeenSelected) {
      continue;
    }

    params.pendingSelections.delete(pendingSelection.selectionId);
    params.annotation
      .forDocument(pendingSelection.documentId)
      .deleteAnnotation(
        pendingSelection.annotation.pageIndex,
        pendingSelection.annotation.id,
      );
    params.events.emitDetached({
      type: "pdfImageSelectionDismissed",
      selectionId: pendingSelection.selectionId,
    });
  }
}

export function dismissPendingEmbedPdfImageSelections(params: {
  pendingSelections: Map<string, PendingEmbedPdfImageSelection>;
  events: PdfDocumentRendererProps["context"]["events"];
}): boolean {
  const selectionIds = Array.from(params.pendingSelections.keys());
  if (selectionIds.length === 0) {
    return false;
  }

  for (const selectionId of selectionIds) {
    params.events.emitDetached({
      type: "pdfImageSelectionDismissed",
      selectionId,
    });
  }
  return true;
}
