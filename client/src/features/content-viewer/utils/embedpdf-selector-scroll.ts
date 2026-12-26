import type {
  AnnotationCapability,
  DocumentManagerCapability,
  PluginRegistry,
  ScrollCapability,
  TrackedAnnotation,
} from "@embedpdf/react-pdf-viewer";
import type { PdfAnnotationObject } from "@embedpdf/models";
import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { waitForAbort } from "@/features/core/utils/cache-read";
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
} from "./embedpdf-annotations";
import type { PdfRendererContext, PdfRendererRef } from "./pdf-renderer-types";
import { locateTextChunkInPdf } from "./text-chunk-location";
import {
  pushEmbedPdfHighlightAnnotations,
  renderEmbedPdfSelector,
} from "./embedpdf-selector-rendering";
import { getHighlightColorValue } from "./pdf-highlight-colors";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "./embedpdf-capabilities";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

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

function showScrollError(
  context: Pick<PdfRendererContext, "events">,
  message: string,
): void {
  context.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message,
  });
}

/**
 * Opens a chat citation (a text chunk): finds its passage in the PDF, shows
 * it as a highlight in the citation's colour and scrolls to it. A chunk has
 * no position in the PDF, only its text and pages.
 */
function scrollEmbedPdfToTextChunk(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  registryRef: PdfRendererRef<PluginRegistry | null>;
  annotationLoadedDocumentIdsRef: PdfRendererRef<Set<string>>;
  selector: TextChunkSelectorEntity;
  documentId: string;
  annotation: AnnotationCapability;
  scroll: ScrollCapability;
  documentManager: DocumentManagerCapability | null;
}): Effect.Effect<void> {
  const { context } = params;
  return Effect.gen(function* () {
    const engine = params.registryRef.current?.getEngine();
    const pdfDocument = params.documentManager?.getDocument(params.documentId);
    if (!engine || !pdfDocument) {
      return;
    }
    const pages = params.selector as {
      pageStart?: unknown;
      pageEnd?: unknown;
    };
    const regions = yield* locateTextChunkInPdf({
      engine,
      document: pdfDocument,
      quote: params.selector.quote,
      pageStart:
        typeof pages.pageStart === "number" ? pages.pageStart : undefined,
      pageEnd: typeof pages.pageEnd === "number" ? pages.pageEnd : undefined,
    });
    if (!regions) {
      showScrollError(context, "Could not find this passage in the PDF.");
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
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        const error = Cause.squash(cause);
        context.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "pdf-viewer:scroll-to-text-chunk",
            errorClass: "yellow",
          },
        });
        showScrollError(context, "Could not open this passage in the PDF.");
      }),
    ),
  );
}

/** An older request stops when `signal` aborts, because the reader opened another highlight. */
export function anchorAndScrollEmbedPdfToSelector(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  registryRef: PdfRendererRef<PluginRegistry | null>;
  annotationLoadedDocumentIdsRef: PdfRendererRef<Set<string>>;
  contentId: string;
  signal: AbortSignal;
}): Promise<void> {
  const { signal } = params;
  return runBoundaryEffect(
    signal.aborted
      ? Effect.void
      : Effect.raceFirst(anchorAndScroll(params), waitForAbort(signal)),
  );
}

function anchorAndScroll(
  params: Omit<
    Parameters<typeof anchorAndScrollEmbedPdfToSelector>[0],
    "signal"
  >,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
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

    const selector =
      context.globalLogic.state.contentEntities[params.contentId];
    if (!selector) {
      showScrollError(
        context,
        "Could not scroll to this highlight. The highlight is not available.",
      );
      return;
    }
    // The highlight plugin gets the same event and opens the other page.
    if (
      selector.type !== "selector" ||
      !context.globalLogic.plugins.highlightAnchoring.isOnCurrentPage(selector)
    ) {
      return;
    }

    if (selector.selector_type === "text_chunk") {
      yield* scrollEmbedPdfToTextChunk({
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
      yield* attempt(() =>
        renderEmbedPdfSelector({
          registry: registryRef.current,
          selector,
          colorValue: getHighlightColorValue({
            color: "color" in selector ? selector.color : undefined,
            context,
          }),
          isAnnotationReady: (activeDocumentId) =>
            annotationLoadedDocumentIdsRef.current.has(activeDocumentId),
        }),
      );
    }

    const isScrolled = scrollEmbedPdfToSelector({
      selector,
      annotation: annotationScope,
      scroll: scroll.forDocument(documentId),
    });
    if (!isScrolled) {
      showScrollError(
        context,
        "Could not scroll to this highlight. It has no position in the PDF.",
      );
    }
  });
}
