import { useEffect } from "react";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { applyViewerDocumentType } from "../utils/viewer-document-type";
import type { ContentViewerPageLogic } from "./content-viewer-page-logic";

export function useViewerDocumentEffects({
  logic,
  context,
  documentType,
  documentTitle,
  isPdfDocument,
  hasDocumentRendered,
  documentRenderCycle,
  selectorId,
  deepLinkedSelectorReady,
  currentViewerContentEntityId,
  currentViewerSelectorCount,
}: {
  logic: ContentViewerPageLogic;
  context: OptionsContextType;
  documentType: string | null;
  documentTitle: string | undefined;
  isPdfDocument: boolean;
  hasDocumentRendered: boolean;
  documentRenderCycle: number;
  selectorId: string | null;
  deepLinkedSelectorReady: boolean;
  currentViewerContentEntityId: string | null;
  currentViewerSelectorCount: number;
}) {
  // Effect: document.body "data-memex-viewer-document-type" attribute that page styles read for the shown document type.
  useEffect(() => applyViewerDocumentType(documentType), [documentType]);
  // Effect: browser tab title while the document is open.
  useEffect(() => {
    logic.syncBrowserDocumentTitle(documentTitle);
  }, [logic, documentTitle]);
  // Effect: highlight renderer of the document DOM; a PDF draws its own highlights, so the web ones are cleared.
  useEffect(() => {
    if (isPdfDocument) {
      context.events.emitDetached({ type: "clearRenderedHighlights" });
    }
  }, [context.events, isPdfDocument]);
  // Effect: highlight renderer of the document DOM, redrawn after each committed render of a web document.
  useEffect(() => {
    if (!hasDocumentRendered || isPdfDocument) {
      return;
    }

    context.events.emitDetached({ type: "rerenderHighlights" });
  }, [
    context.events,
    hasDocumentRendered,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each render of the document draws new highlights
    documentRenderCycle,
    isPdfDocument,
  ]);
  // Effect: highlight renderer of the document DOM; scrolls to the route's highlight once the document shows it.
  useEffect(() => {
    logic.scrollToDeepLinkedSelector({
      selectorId,
      deepLinkedSelectorReady,
      hasDocumentRendered,
      isPdfDocument,
    });
  }, [
    logic,
    deepLinkedSelectorReady,
    hasDocumentRendered,
    isPdfDocument,
    selectorId,
  ]);
  // Effect: highlight renderer of the document DOM, redrawn now and after a 120 ms timer when the content changes.
  useEffect(() => {
    if (!hasDocumentRendered || isPdfDocument) {
      return;
    }

    context.events.emitDetached({ type: "rerenderHighlights" });

    const delayedRerenderTimeout = window.setTimeout(() => {
      context.events.emitDetached({ type: "rerenderHighlights" });
    }, 120);

    return () => {
      window.clearTimeout(delayedRerenderTimeout);
    };
  }, [
    context.events,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each render of a document draws new highlights
    currentViewerContentEntityId,
    documentRenderCycle,
    hasDocumentRendered,
    isPdfDocument,
  ]);
  // Effect: highlight renderer of the document DOM, redrawn when the document gains or changes highlights.
  useEffect(() => {
    logic.rerenderHighlightsForSelectorCount({
      currentViewerContentEntityId,
      currentViewerSelectorCount,
      hasDocumentRendered,
      isPdfDocument,
    });
  }, [
    logic,
    currentViewerContentEntityId,
    currentViewerSelectorCount,
    hasDocumentRendered,
    isPdfDocument,
  ]);
}
