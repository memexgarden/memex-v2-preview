import {
  type PdfAnnotationObject,
  PdfAnnotationSubtype,
  type PdfLinkAnnoObject,
} from "@embedpdf/models";
import type {
  AnnotationCapability,
  ScrollCapability,
  SelectionCapability,
  ViewportCapability,
} from "@embedpdf/react-pdf-viewer";
import {
  getEmbedPdfPageRectClientRect,
  type PdfSelectionClientRect,
} from "./embedpdf-client-rects";

const PDF_LINK_CLICK_MAX_MOVEMENT_PX = 3;

type EmbedPdfNavigableLinkAnnotation = PdfLinkAnnoObject & {
  target: NonNullable<PdfLinkAnnoObject["target"]>;
};

function isEmbedPdfNavigableLinkAnnotation(
  annotation: PdfAnnotationObject,
): annotation is EmbedPdfNavigableLinkAnnotation {
  return (
    annotation.type === PdfAnnotationSubtype.LINK && annotation.target != null
  );
}

function isClientPointInsideRect(params: {
  clientX: number;
  clientY: number;
  rect: Pick<PdfSelectionClientRect, "left" | "top" | "right" | "bottom">;
}): boolean {
  return (
    params.clientX >= params.rect.left &&
    params.clientX <= params.rect.right &&
    params.clientY >= params.rect.top &&
    params.clientY <= params.rect.bottom
  );
}

function getEmbedPdfLinkAnnotationAtClientPoint(params: {
  annotation: AnnotationCapability;
  container: HTMLElement;
  documentId: string;
  scroll: ScrollCapability;
  viewport: ViewportCapability;
  clientX: number;
  clientY: number;
}): EmbedPdfNavigableLinkAnnotation | null {
  const annotationScope = params.annotation.forDocument(params.documentId);
  const linkAnnotations = annotationScope
    .getAnnotations()
    .map((trackedAnnotation) => trackedAnnotation.object)
    .filter(isEmbedPdfNavigableLinkAnnotation);

  for (let index = linkAnnotations.length - 1; index >= 0; index -= 1) {
    const linkAnnotation = linkAnnotations[index];
    const rect = getEmbedPdfPageRectClientRect({
      container: params.container,
      documentId: params.documentId,
      pageIndex: linkAnnotation.pageIndex,
      rect: linkAnnotation.rect,
      scroll: params.scroll,
      viewport: params.viewport,
    });
    if (
      rect &&
      isClientPointInsideRect({
        clientX: params.clientX,
        clientY: params.clientY,
        rect,
      })
    ) {
      return linkAnnotation;
    }
  }

  return null;
}

export function setupEmbedPdfLinkClickNavigation(params: {
  element: HTMLElement;
  container: HTMLElement;
  annotation: AnnotationCapability;
  selection: SelectionCapability;
  scroll: ScrollCapability;
  viewport: ViewportCapability;
  getDocumentId: () => string | null;
}): () => void {
  let pointerDownLink: {
    documentId: string;
    annotationId: string;
    clientX: number;
    clientY: number;
  } | null = null;

  const getLinkAtEventPoint = (
    event: Pick<MouseEvent, "clientX" | "clientY">,
  ) => {
    const documentId = params.getDocumentId();
    if (!documentId) {
      return null;
    }

    const linkAnnotation = getEmbedPdfLinkAnnotationAtClientPoint({
      annotation: params.annotation,
      container: params.container,
      documentId,
      scroll: params.scroll,
      viewport: params.viewport,
      clientX: event.clientX,
      clientY: event.clientY,
    });
    return linkAnnotation ? { documentId, linkAnnotation } : null;
  };

  const handlePointerDown = (event: PointerEvent) => {
    if (event.button !== 0) {
      pointerDownLink = null;
      return;
    }

    const linkAtPoint = getLinkAtEventPoint(event);
    pointerDownLink = linkAtPoint
      ? {
          documentId: linkAtPoint.documentId,
          annotationId: linkAtPoint.linkAnnotation.id,
          clientX: event.clientX,
          clientY: event.clientY,
        }
      : null;
  };

  const resetPointerDownLink = () => {
    pointerDownLink = null;
  };

  const handleClick = (event: MouseEvent) => {
    if (!pointerDownLink) {
      return;
    }

    const movementPx = Math.hypot(
      event.clientX - pointerDownLink.clientX,
      event.clientY - pointerDownLink.clientY,
    );
    if (movementPx > PDF_LINK_CLICK_MAX_MOVEMENT_PX) {
      resetPointerDownLink();
      return;
    }

    const linkAtPoint = getLinkAtEventPoint(event);
    if (
      !linkAtPoint ||
      linkAtPoint.documentId !== pointerDownLink.documentId ||
      linkAtPoint.linkAnnotation.id !== pointerDownLink.annotationId
    ) {
      resetPointerDownLink();
      return;
    }

    const annotationScope = params.annotation.forDocument(
      linkAtPoint.documentId,
    );
    params.selection.forDocument(linkAtPoint.documentId).clear();
    annotationScope.deselectAnnotation();
    annotationScope.navigateTarget(linkAtPoint.linkAnnotation.target);
    resetPointerDownLink();

    if (event.cancelable) {
      event.preventDefault();
    }
    event.stopImmediatePropagation();
  };

  const listenerOptions: AddEventListenerOptions = { capture: true };
  params.element.addEventListener(
    "pointerdown",
    handlePointerDown,
    listenerOptions,
  );
  params.element.addEventListener(
    "pointercancel",
    resetPointerDownLink,
    listenerOptions,
  );
  params.element.addEventListener("click", handleClick, listenerOptions);

  return () => {
    resetPointerDownLink();
    params.element.removeEventListener(
      "pointerdown",
      handlePointerDown,
      listenerOptions,
    );
    params.element.removeEventListener(
      "pointercancel",
      resetPointerDownLink,
      listenerOptions,
    );
    params.element.removeEventListener("click", handleClick, listenerOptions);
  };
}
