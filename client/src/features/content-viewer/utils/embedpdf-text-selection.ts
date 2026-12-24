import type {
  AnnotationCapability,
  PluginRegistry,
  SelectionCapability,
} from "@embedpdf/react-pdf-viewer";
import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  ActiveEmbedPdfTextSelection,
  CachedEmbedPdfTextSelection,
  PdfRendererContext,
  PdfRendererRef,
} from "./pdf-renderer-types";
import { runPdfTask } from "./run-pdf-task";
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

export function readEmbedPdfTextSelectionData(params: {
  selection: SelectionCapability;
  documentId: string;
}): Effect.Effect<EmbedPdfTextSelectionData, unknown> {
  return Effect.gen(function* () {
    const { selectionScope, ...data } = yield* Effect.try({
      try: () => {
        const selectionScope = params.selection.forDocument(params.documentId);
        return {
          selectionScope,
          formattedSelection: selectionScope.getFormattedSelection(),
          highlightRects: selectionScope.getHighlightRects(),
          boundingRects: selectionScope.getBoundingRects(),
          selectionState: selectionScope.getState(),
        };
      },
      catch: (error) => error,
    });
    const selectedTextParts = yield* runPdfTask(() =>
      selectionScope.getSelectedText(),
    );
    return {
      ...data,
      selectedTextParts,
      selectedText: selectedTextParts.join("\n").trim(),
    };
  });
}

/** Keeps the text of the newest selection. An older read cannot replace it. */
export function trackEmbedPdfTextSelection(params: {
  registry: PluginRegistry;
  services: Pick<PdfRendererContext["services"], "logger">;
  activeSelectionRef: PdfRendererRef<ActiveEmbedPdfTextSelection | null>;
  onSelectionDataChanged?: (
    selection: CachedEmbedPdfTextSelection | null,
  ) => void;
}): () => void {
  const { services } = params;
  const selection = getEmbedPdfCapability<SelectionCapability>(
    params.registry,
    "selection",
  );
  if (!selection) {
    return () => {};
  }

  const tracking = new AbortController();
  const reads = new LatestRequest(tracking.signal);
  const clear = (documentId: string) => {
    if (params.activeSelectionRef.current?.documentId === documentId) {
      params.activeSelectionRef.current = null;
    }
    params.onSelectionDataChanged?.(null);
  };
  const selectionCleanup = selection.onSelectionChange((event) => {
    const { documentId } = event;
    const signal = reads.start();
    if (!event.selection) {
      clear(documentId);
      return;
    }

    void runTask({
      name: "readPdfTextSelection",
      deps: { services },
      signal,
      task: () =>
        readEmbedPdfTextSelectionData({ selection, documentId }).pipe(
          Effect.map((data) => {
            if (signal.aborted) return;
            if (!data.selectedText) {
              clear(documentId);
              return;
            }

            params.activeSelectionRef.current = {
              selectionId: `embedpdf-text-selection:${documentId}`,
              documentId,
            };
            params.onSelectionDataChanged?.({ documentId, data });
          }),
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              // The kept text is of an older selection.
              clear(documentId);
              services.logger.error("Failed to read the PDF text selection", {
                error,
              });
            }),
          ),
        ),
    });
  });

  return () => {
    tracking.abort();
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
