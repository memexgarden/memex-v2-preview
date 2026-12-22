import type {
  AnnotationCapability,
  DocumentManagerCapability,
} from "@embedpdf/react-pdf-viewer";
import type {
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfImageSelection,
} from "./pdf-renderer-types";
import { getEmbedPdfActiveDocumentId } from "./embedpdf-capabilities";
import { dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection } from "./embedpdf-pending-image-selections";
import { getSelectedMemexPdfSelectorIds } from "./embedpdf-selector-ids";
import { syncFocusedEmbedPdfSelectorColors } from "./embedpdf-annotation-updates";

/** Follows a changed annotation selection: pending selections and focus colours. */
export function syncEmbedPdfAnnotationSelection(params: {
  event: Parameters<Parameters<AnnotationCapability["onStateChange"]>[0]>[0];
  annotation: AnnotationCapability;
  documentManager: DocumentManagerCapability | null;
  context: Pick<
    PdfRendererContext,
    "events" | "globalLogic" | "uiCapabilities"
  >;
  pendingPdfImageSelectionsRef: PdfRendererRef<
    Map<string, PendingEmbedPdfImageSelection>
  >;
  previousPdfSelectionKeyRef: PdfRendererRef<string | null>;
  focusedPdfSelectorIdsRef: PdfRendererRef<Set<string>>;
  setPreviousPdfSelectionKey: (selectionKey: string | null) => void;
  setFocusedPdfSelectorIds: (selectorIds: Set<string>) => void;
}): void {
  const {
    event,
    annotation,
    documentManager,
    context,
    pendingPdfImageSelectionsRef,
    previousPdfSelectionKeyRef,
    focusedPdfSelectorIdsRef,
    setPreviousPdfSelectionKey,
    setFocusedPdfSelectorIds,
  } = params;
  const activeDocumentId = getEmbedPdfActiveDocumentId({
    documentManager,
  });
  if (activeDocumentId !== event.documentId) {
    return;
  }

  const selectionKey = `${event.documentId}:${event.state.selectedUids.join(",")}`;
  if (previousPdfSelectionKeyRef.current === selectionKey) {
    return;
  }
  setPreviousPdfSelectionKey(selectionKey);

  const annotationScope = annotation.forDocument(event.documentId);
  dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection({
    pendingSelections: pendingPdfImageSelectionsRef.current,
    selectedUids: event.state.selectedUids,
    annotation,
    documentId: event.documentId,
    events: context.events,
  });
  const mergedContentEntities = {
    ...context.globalLogic.state.contentEntities,
    ...context.globalLogic.state.contentEntities,
  };
  const nextFocusedSelectorIds = new Set(
    getSelectedMemexPdfSelectorIds({
      annotation: annotationScope,
      contentEntities: mergedContentEntities,
    }),
  );
  syncFocusedEmbedPdfSelectorColors({
    annotation: annotationScope,
    previousFocusedSelectorIds: focusedPdfSelectorIdsRef.current,
    nextFocusedSelectorIds,
    contentEntities: mergedContentEntities,
    context,
    colorUtils: context.uiCapabilities.annotations.colorUtils,
  });
  setFocusedPdfSelectorIds(nextFocusedSelectorIds);
  if (event.state.selectedUids.length === 0) {
    setPreviousPdfSelectionKey(null);
  }
}
