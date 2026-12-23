import type {
  AnnotationCapability,
  PluginRegistry,
  SelectionCapability,
} from "@embedpdf/react-pdf-viewer";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  ActiveEmbedPdfTextSelection,
  CachedEmbedPdfTextSelection,
  PdfRendererRef,
} from "./pdf-renderer-types";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";
import type { EmbedPdfTextSelectionData } from "./embedpdf-annotations";
import { getNativePdfTextSelectionFollowUp } from "./embedpdf-text-selection-match";

function getActiveEmbedPdfTextSelection(params: {
  documentId: string;
  activeSelectionRef: PdfRendererRef<ActiveEmbedPdfTextSelection | null>;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
}): ActiveEmbedPdfTextSelection | null {
  if (params.activeSelectionRef.current?.documentId !== params.documentId) {
    return null;
  }
  if (params.latestSelectionRef.current?.documentId !== params.documentId) {
    return null;
  }
  if (!params.latestSelectionRef.current.data.selectedText.trim()) {
    return null;
  }

  return params.activeSelectionRef.current;
}

function getCachedEmbedPdfTextSelection(params: {
  documentId: string;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
}): CachedEmbedPdfTextSelection | null {
  if (params.latestSelectionRef.current?.documentId !== params.documentId) {
    return null;
  }
  if (!params.latestSelectionRef.current.data.selectedText.trim()) {
    return null;
  }

  return params.latestSelectionRef.current;
}

export function getEmbedPdfTextSelectionRequest(params: {
  documentId: string;
  activeSelectionRef: PdfRendererRef<ActiveEmbedPdfTextSelection | null>;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
}): ActiveEmbedPdfTextSelection | null {
  const activeSelection = getActiveEmbedPdfTextSelection(params);
  if (activeSelection) {
    return activeSelection;
  }
  const cachedSelection = getCachedEmbedPdfTextSelection(params);
  if (!cachedSelection) {
    return null;
  }

  return {
    selectionId: `embedpdf-text-selection:${params.documentId}`,
    documentId: params.documentId,
  };
}

export function createEmbedPdfHighlightForCurrentSelection(params: {
  registry: PluginRegistry | null;
  documentId: string;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
}): boolean {
  return createEmbedPdfTextMarkupForCurrentSelection({
    registry: params.registry,
    documentId: params.documentId,
    latestSelectionRef: params.latestSelectionRef,
    toolId: "highlight",
  });
}

function createEmbedPdfTextMarkupForCurrentSelection(params: {
  registry: PluginRegistry | null;
  documentId: string;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
  toolId: "highlight";
}): boolean {
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    params.registry,
    "annotation",
  );
  const selection = getEmbedPdfCapability<SelectionCapability>(
    params.registry,
    "selection",
  );
  if (!annotation || !selection) {
    return false;
  }

  const selectionScope = selection.forDocument(params.documentId);
  const formattedSelection = selectionScope.getFormattedSelection();
  if (formattedSelection.length === 0) {
    return false;
  }

  const textMarkupTool = annotation.getTool(params.toolId);
  if (!textMarkupTool) {
    return false;
  }

  const selectedText =
    getCachedEmbedPdfTextSelection({
      documentId: params.documentId,
      latestSelectionRef: params.latestSelectionRef,
    })?.data.selectedText || undefined;
  const annotationScope = annotation.forDocument(params.documentId);
  const shouldSelectAfterCreate =
    textMarkupTool.behavior?.selectAfterCreate ?? true;

  for (const selectionEntry of formattedSelection) {
    const annotationId = generateUUID();
    annotationScope.createAnnotation(selectionEntry.pageIndex, {
      ...textMarkupTool.defaults,
      id: annotationId,
      pageIndex: selectionEntry.pageIndex,
      rect: selectionEntry.rect,
      segmentRects: selectionEntry.segmentRects,
      created: new Date(),
      ...(selectedText ? { custom: { text: selectedText } } : {}),
    } as PdfAnnotationObject);

    if (shouldSelectAfterCreate) {
      annotationScope.selectAnnotation(selectionEntry.pageIndex, annotationId);
    }
  }

  selectionScope.clear();
  annotation.setActiveTool(null);
  return true;
}

export async function readEmbedPdfTextSelectionData(params: {
  selection: SelectionCapability;
  documentId: string;
}): Promise<EmbedPdfTextSelectionData> {
  const selectionScope = params.selection.forDocument(params.documentId);
  const formattedSelection = selectionScope.getFormattedSelection();
  const highlightRects = selectionScope.getHighlightRects();
  const boundingRects = selectionScope.getBoundingRects();
  const selectionState = selectionScope.getState();
  const selectedTextParts = await selectionScope.getSelectedText().toPromise();
  const selectedText = selectedTextParts.join("\n").trim();

  return {
    formattedSelection,
    highlightRects,
    boundingRects,
    selectedTextParts,
    selectedText,
    selectionState,
  };
}

export function trackEmbedPdfTextSelection(params: {
  registry: PluginRegistry;
  activeSelectionRef: PdfRendererRef<ActiveEmbedPdfTextSelection | null>;
  onSelectionDataChanged?: (
    selection: CachedEmbedPdfTextSelection | null,
  ) => void;
}): () => void {
  const selection = getEmbedPdfCapability<SelectionCapability>(
    params.registry,
    "selection",
  );
  if (!selection) {
    return () => {};
  }

  const selectionCleanup = selection.onSelectionChange((event) => {
    if (!event.selection) {
      if (params.activeSelectionRef.current?.documentId === event.documentId) {
        params.activeSelectionRef.current = null;
      }
      params.onSelectionDataChanged?.(null);
      return;
    }

    void readEmbedPdfTextSelectionData({
      selection,
      documentId: event.documentId,
    })
      .then((data) => {
        if (!data.selectedText.trim()) {
          if (
            params.activeSelectionRef.current?.documentId === event.documentId
          ) {
            params.activeSelectionRef.current = null;
          }
          params.onSelectionDataChanged?.(null);
          return;
        }

        params.activeSelectionRef.current = {
          selectionId: `embedpdf-text-selection:${event.documentId}`,
          documentId: event.documentId,
        };
        params.onSelectionDataChanged?.({
          documentId: event.documentId,
          data,
        });
      })
      .catch(() => undefined);
  });

  return () => {
    selectionCleanup();
    params.activeSelectionRef.current = null;
    params.onSelectionDataChanged?.(null);
  };
}

export function clearEmbedPdfTextSelectionForTooltipTransition(params: {
  selection: Pick<SelectionCapability, "forDocument"> | null;
  documentId: string;
  followUp: Pick<
    ReturnType<typeof getNativePdfTextSelectionFollowUp>,
    "shouldSelectAnnotation"
  >;
}): void {
  if (!params.selection || !params.followUp.shouldSelectAnnotation) {
    return;
  }

  params.selection.forDocument(params.documentId).clear();
}
