import type {
  ScrollCapability,
  ViewportCapability,
} from "@embedpdf/react-pdf-viewer";
import type { PdfAnnotationObject, Rect } from "@embedpdf/models";

type EmbedPdfGeometryRect = {
  origin: {
    x: number;
    y: number;
  };
  size: {
    width: number;
    height: number;
  };
};

export type PdfSelectionClientRect = {
  x: number;
  y: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
};

export function getEmbedPdfViewportElement(
  container: HTMLElement,
): HTMLElement {
  const host = container.querySelector("embedpdf-container") as
    (HTMLElement & { shadowRoot?: ShadowRoot | null }) | null;
  const shadowRoot = host?.shadowRoot;
  if (!shadowRoot) {
    return container;
  }

  const scrollCandidate = Array.from(
    shadowRoot.querySelectorAll<HTMLElement>("*"),
  ).find((element) => {
    const style = window.getComputedStyle(element);
    const scrollsVertically =
      style.overflowY === "auto" || style.overflowY === "scroll";
    return (
      element.clientHeight > 0 &&
      (scrollsVertically || element.scrollHeight > element.clientHeight + 1)
    );
  });
  const documentContent =
    shadowRoot.querySelector<HTMLElement>("#document-content");

  return scrollCandidate ?? documentContent ?? container;
}

export function getEmbedPdfTextSelectionClientRect(params: {
  container: HTMLElement;
  documentId: string;
  placement: {
    pageIndex: number;
    rect: EmbedPdfGeometryRect;
    isVisible: boolean;
  };
  scroll: ScrollCapability;
  viewport: ViewportCapability;
}) {
  const viewportRect = params.scroll
    .forDocument(params.documentId)
    .getRectPositionForPage(params.placement.pageIndex, params.placement.rect);
  if (!viewportRect) {
    return null;
  }

  const metrics = params.viewport.forDocument(params.documentId).getMetrics();
  const viewportElementRect = getEmbedPdfViewportElement(
    params.container,
  ).getBoundingClientRect();
  const left =
    viewportElementRect.left + viewportRect.origin.x - metrics.scrollLeft;
  const top =
    viewportElementRect.top + viewportRect.origin.y - metrics.scrollTop;
  const width = viewportRect.size.width;
  const height = viewportRect.size.height;

  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  };
}

export function getEmbedPdfPageRectClientRect(params: {
  container: HTMLElement;
  documentId: string;
  pageIndex: number;
  rect: Rect;
  scroll: ScrollCapability;
  viewport: ViewportCapability;
}): PdfSelectionClientRect | null {
  const viewportRect = params.scroll
    .forDocument(params.documentId)
    .getRectPositionForPage(params.pageIndex, params.rect);
  if (!viewportRect) {
    return null;
  }

  const metrics = params.viewport.forDocument(params.documentId).getMetrics();
  const viewportElementRect = getEmbedPdfViewportElement(
    params.container,
  ).getBoundingClientRect();
  const left =
    viewportElementRect.left + viewportRect.origin.x - metrics.scrollLeft;
  const top =
    viewportElementRect.top + viewportRect.origin.y - metrics.scrollTop;
  const width = viewportRect.size.width;
  const height = viewportRect.size.height;

  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  };
}

export function getEmbedPdfAnnotationClientRect(params: {
  container: HTMLElement;
  documentId: string;
  annotation: PdfAnnotationObject;
  scroll: ScrollCapability;
  viewport: ViewportCapability;
}) {
  return getEmbedPdfTextSelectionClientRect({
    container: params.container,
    documentId: params.documentId,
    placement: {
      pageIndex: params.annotation.pageIndex,
      rect: params.annotation.rect,
      isVisible: true,
    },
    scroll: params.scroll,
    viewport: params.viewport,
  });
}
