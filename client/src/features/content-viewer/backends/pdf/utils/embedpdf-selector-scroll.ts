import type {
  AnnotationCapability,
  DocumentManagerCapability,
  PluginRegistry,
  ScrollCapability,
  TrackedAnnotation,
} from "@embedpdf/react-pdf-viewer";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  SelectorEntity,
  TextChunkSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import {
  getPdfAnnotationSelectorId,
  getTextMarkupSelectorIdFromAnnotationId,
} from "./embedpdf-selector-ids";
import {
  buildEmbedPdfAnnotationsFromMemexSelector,
  buildEmbedPdfHighlightAnnotationsFromMemexSelector,
} from "../embedpdf-annotations";
import type { PdfRendererContext, PdfRendererRef } from "./pdf-renderer-types";
import { locateTextChunkInPdf } from "../text-chunk-location";
import {
  pushEmbedPdfHighlightAnnotations,
  renderEmbedPdfSelector,
} from "./embedpdf-selector-rendering";
import { getHighlightColorValue } from "./pdf-highlight-colors";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "./embedpdf-capabilities";

type EmbedPdfAnnotationScroller = {
  getAnnotations(): Array<TrackedAnnotation<PdfAnnotationObject>>;
  selectAnnotation?: (pageIndex: number, annotationId: string) => void;
};

export function findEmbedPdfAnnotationForSelector(params: {
  annotation: EmbedPdfAnnotationScroller;
  selectorId: string;
}): TrackedAnnotation<PdfAnnotationObject> | null {
  return (
    params.annotation.getAnnotations().find((trackedAnnotation) => {
      const annotationId = getPdfAnnotationSelectorId(trackedAnnotation.object);
      return (
        annotationId === params.selectorId ||
        getTextMarkupSelectorIdFromAnnotationId(annotationId) ===
          params.selectorId
      );
    }) ?? null
  );
}

export function scrollEmbedPdfToSelector(params: {
  selector: SelectorEntity;
  annotation: EmbedPdfAnnotationScroller;
  scroll: Pick<ScrollCapability, "scrollToPage">;
}): boolean {
  const matchedAnnotation = findEmbedPdfAnnotationForSelector({
    annotation: params.annotation,
    selectorId: params.selector.id,
  });

  if (matchedAnnotation) {
    params.annotation.selectAnnotation?.(
      matchedAnnotation.object.pageIndex,
      matchedAnnotation.object.id,
    );
    params.scroll.scrollToPage({
      pageNumber: matchedAnnotation.object.pageIndex + 1,
      pageCoordinates: matchedAnnotation.object.rect.origin,
      behavior: "smooth",
      alignY: 10,
    });
    return true;
  }

  const selectorAnnotations = buildEmbedPdfAnnotationsFromMemexSelector({
    selector: params.selector,
    colorValue: "transparent",
  });
  const firstAnnotation = selectorAnnotations[0];
  if (!firstAnnotation) {
    return false;
  }

  params.scroll.scrollToPage({
    pageNumber: firstAnnotation.pageIndex + 1,
    pageCoordinates: firstAnnotation.rect.origin,
    behavior: "smooth",
    alignY: 10,
  });
  return true;
}

/**
 * Opens a chat citation (a text chunk): finds its passage in the PDF, shows
 * it as a highlight in the citation's colour and scrolls to it. A chunk has
 * no position in the PDF, only its text and pages.
 */
async function scrollEmbedPdfToTextChunk(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  registryRef: PdfRendererRef<PluginRegistry | null>;
  annotationLoadedDocumentIdsRef: PdfRendererRef<Set<string>>;
  selector: TextChunkSelectorEntity;
  documentId: string;
  annotation: AnnotationCapability;
  scroll: ScrollCapability;
  documentManager: DocumentManagerCapability | null;
}): Promise<void> {
  const { context } = params;
  const engine = params.registryRef.current?.getEngine();
  const pdfDocument = params.documentManager?.getDocument(params.documentId);
  if (!engine || !pdfDocument) {
    return;
  }
  const pages = params.selector as {
    pageStart?: unknown;
    pageEnd?: unknown;
  };
  try {
    const regions = await locateTextChunkInPdf({
      engine,
      document: pdfDocument,
      quote: params.selector.quote,
      pageStart:
        typeof pages.pageStart === "number" ? pages.pageStart : undefined,
      pageEnd: typeof pages.pageEnd === "number" ? pages.pageEnd : undefined,
    });
    if (!regions) {
      context.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not find this passage in the PDF",
      });
      return;
    }
    const passage: TextSelectorEntity = {
      ...params.selector,
      selector_type: "text_selector",
      position: {
        selectors: [
          { type: "TextQuoteSelector", exact: params.selector.quote },
          { type: "TextRegionSelector", regions },
        ],
      },
    } as TextSelectorEntity;
    pushEmbedPdfHighlightAnnotations({
      annotation: params.annotation,
      documentId: params.documentId,
      annotations: buildEmbedPdfHighlightAnnotationsFromMemexSelector({
        selector: passage,
        colorValue: getHighlightColorValue({
          color: params.selector.color,
          context,
        }),
      }),
      isAnnotationReady: params.annotationLoadedDocumentIdsRef.current.has(
        params.documentId,
      ),
    });
    scrollEmbedPdfToSelector({
      selector: passage,
      annotation: params.annotation.forDocument(params.documentId),
      scroll: params.scroll.forDocument(params.documentId),
    });
  } catch (error) {
    context.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "pdf-viewer:scroll-to-text-chunk",
        errorClass: "yellow",
      },
    });
    context.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Could not open this passage in the PDF",
    });
  }
}

export async function anchorAndScrollEmbedPdfToSelector(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  registryRef: PdfRendererRef<PluginRegistry | null>;
  annotationLoadedDocumentIdsRef: PdfRendererRef<Set<string>>;
  contentId: string;
}): Promise<void> {
  const { context, registryRef, annotationLoadedDocumentIdsRef } = params;
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    registryRef.current,
    "annotation",
  );
  const scroll = getEmbedPdfCapability<ScrollCapability>(
    registryRef.current,
    "scroll",
  );
  const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
    registryRef.current,
    "document-manager",
  );
  const documentId = getEmbedPdfActiveDocumentId({
    documentManager,
  });
  if (!annotation || !scroll || !documentId) {
    return;
  }

  const selector = context.globalLogic.state.contentEntities[params.contentId];
  if (selector?.type !== "selector") {
    return;
  }

  if (selector.selector_type === "text_chunk") {
    await scrollEmbedPdfToTextChunk({
      context,
      registryRef,
      annotationLoadedDocumentIdsRef,
      selector,
      documentId,
      annotation,
      scroll,
      documentManager,
    });
    return;
  }

  const annotationScope = annotation.forDocument(documentId);
  if (
    !findEmbedPdfAnnotationForSelector({
      annotation: annotationScope,
      selectorId: selector.id,
    })
  ) {
    await renderEmbedPdfSelector({
      registry: registryRef.current,
      selector,
      colorValue: getHighlightColorValue({
        color: "color" in selector ? selector.color : undefined,
        context,
      }),
      isAnnotationReady: (activeDocumentId) =>
        annotationLoadedDocumentIdsRef.current.has(activeDocumentId),
    });
  }

  scrollEmbedPdfToSelector({
    selector,
    annotation: annotationScope,
    scroll: scroll.forDocument(documentId),
  });
}
