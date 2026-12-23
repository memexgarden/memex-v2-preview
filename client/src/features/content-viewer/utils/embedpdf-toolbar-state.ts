import type {
  DocumentManagerCapability,
  HistoryCapability,
  ScrollCapability,
  SearchCapability,
  SpreadCapability,
  UICapability,
  ZoomCapability,
} from "@embedpdf/react-pdf-viewer";
import { getEmbedPdfActiveDocumentId } from "./embedpdf-capabilities";

/** Reports each EmbedPDF state change that the toolbar controls show. */
export function subscribeToEmbedPdfToolbarState(params: {
  zoom: ZoomCapability | null;
  search: SearchCapability | null;
  spread: SpreadCapability | null;
  scroll: ScrollCapability | null;
  history: HistoryCapability | null;
  documentManager: DocumentManagerCapability | null;
  ui: UICapability | null;
  onToolbarStateChanged: () => void;
}): Array<() => void> {
  const { zoom, search, spread, scroll, history, documentManager, ui } = params;
  const cleanups: Array<() => void> = [];
  const zoomStateCleanup = zoom?.onStateChange(() => {
    params.onToolbarStateChanged();
  });
  if (zoomStateCleanup) {
    cleanups.push(zoomStateCleanup);
  }
  const searchStateCleanup = search?.onStateChange(() => {
    params.onToolbarStateChanged();
  });
  if (searchStateCleanup) {
    cleanups.push(searchStateCleanup);
  }
  const spreadCleanup = spread?.onSpreadChange(() => {
    params.onToolbarStateChanged();
  });
  if (spreadCleanup) {
    cleanups.push(spreadCleanup);
  }
  const scrollStateCleanup = scroll?.onStateChange(() => {
    params.onToolbarStateChanged();
  });
  if (scrollStateCleanup) {
    cleanups.push(scrollStateCleanup);
  }
  const historyStateCleanup = history?.onHistoryChange(() => {
    params.onToolbarStateChanged();
  });
  if (historyStateCleanup) {
    cleanups.push(historyStateCleanup);
  }
  const toolbarDocumentId = getEmbedPdfActiveDocumentId({
    documentManager,
  });
  const sidebarCleanup = toolbarDocumentId
    ? ui?.forDocument(toolbarDocumentId).onSidebarChanged(() => {
        params.onToolbarStateChanged();
      })
    : undefined;
  if (sidebarCleanup) {
    cleanups.push(sidebarCleanup);
  }
  return cleanups;
}
