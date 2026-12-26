import type { PdfAnnotationObject } from "@embedpdf/models";
import { Effect } from "effect";
import type {
  ScrollCapability,
  SelectionCapability,
  ViewportCapability,
} from "@embedpdf/react-pdf-viewer";
import {
  getEmbedPdfTextSelectionClientRect,
  type PdfSelectionClientRect,
} from "./embedpdf-client-rects";
import type { CachedEmbedPdfTextSelection } from "./pdf-renderer-types";
import { isTextMarkupAnnotation } from "./embedpdf-annotation-kinds";
import {
  doesEmbedPdfTextSelectionMatchAnnotation,
  getAnnotationTextMarkupRects,
} from "./embedpdf-text-selection-match";
import { readEmbedPdfTextSelectionData } from "./embedpdf-text-selection";

export function getPdfAnnotationText(annotation: PdfAnnotationObject): string {
  const custom =
    annotation.custom != null && typeof annotation.custom === "object"
      ? (annotation.custom as { text?: unknown })
      : null;
  if (typeof custom?.text === "string" && custom.text.trim().length > 0) {
    return custom.text.trim();
  }

  if (
    "contents" in annotation &&
    typeof annotation.contents === "string" &&
    annotation.contents.trim().length > 0
  ) {
    return annotation.contents.trim();
  }

  if (
    "text" in annotation &&
    typeof annotation.text === "string" &&
    annotation.text.trim().length > 0
  ) {
    return annotation.text.trim();
  }

  return "";
}

function getEmbedPdfTextLayerRoot(container: HTMLElement): ParentNode {
  const host = container.querySelector("embedpdf-container") as
    (HTMLElement & { shadowRoot?: ShadowRoot | null }) | null;
  return host?.shadowRoot ?? container;
}

function rectsIntersect(a: PdfSelectionClientRect, b: DOMRect): boolean {
  const left = a.left;
  const top = a.top;
  const right = a.right;
  const bottom = a.bottom;

  return left < b.right && right > b.left && top < b.bottom && bottom > b.top;
}

function normalizeExtractedPdfText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function getEmbedPdfAnnotationTextFromSelectionData(params: {
  annotation: PdfAnnotationObject;
  documentId: string;
  cachedSelection: CachedEmbedPdfTextSelection | null;
}): string {
  if (
    !params.cachedSelection ||
    params.cachedSelection.documentId !== params.documentId ||
    !params.cachedSelection.data.selectedText ||
    !isTextMarkupAnnotation(params.annotation) ||
    !doesEmbedPdfTextSelectionMatchAnnotation({
      data: params.cachedSelection.data,
      annotation: params.annotation,
    })
  ) {
    return "";
  }

  return params.cachedSelection.data.selectedText;
}

export function getEmbedPdfAnnotationTextFromActiveSelection(params: {
  annotation: PdfAnnotationObject;
  documentId: string;
  selection: SelectionCapability | null;
}): Effect.Effect<string> {
  if (!params.selection || !isTextMarkupAnnotation(params.annotation)) {
    return Effect.succeed("");
  }

  return readEmbedPdfTextSelectionData({
    selection: params.selection,
    documentId: params.documentId,
  }).pipe(
    Effect.flatMap((data) =>
      Effect.try({
        try: () =>
          doesEmbedPdfTextSelectionMatchAnnotation({
            data,
            annotation: params.annotation,
          })
            ? data.selectedText
            : "",
        catch: (error) => error,
      }),
    ),
    // The caller then reads the text from the page.
    Effect.catch(() => Effect.succeed("")),
  );
}

export function getEmbedPdfAnnotationTextFromDom(params: {
  annotation: PdfAnnotationObject;
  container: HTMLElement | null;
  documentId: string;
  scroll: ScrollCapability | null;
  viewport: ViewportCapability | null;
}): string {
  if (!params.container || !params.scroll || !params.viewport) {
    return "";
  }

  const clientRects = getAnnotationTextMarkupRects(params.annotation).flatMap(
    (rect) => {
      const clientRect = getEmbedPdfTextSelectionClientRect({
        container: params.container!,
        documentId: params.documentId,
        placement: {
          pageIndex: params.annotation.pageIndex,
          rect,
          isVisible: true,
        },
        scroll: params.scroll!,
        viewport: params.viewport!,
      });
      return clientRect ? [clientRect] : [];
    },
  );
  if (clientRects.length === 0) {
    return "";
  }

  const root = getEmbedPdfTextLayerRoot(params.container);
  const textElements = Array.from(
    root.querySelectorAll<HTMLElement>(".textLayer span"),
  )
    .map((element, index) => ({
      element,
      index,
      rect: element.getBoundingClientRect(),
      text: element.textContent ?? "",
    }))
    .filter((entry) => {
      if (entry.text.trim().length === 0) {
        return false;
      }
      return clientRects.some((rect) => rectsIntersect(rect, entry.rect));
    })
    .sort((a, b) => {
      const topDifference = a.rect.top - b.rect.top;
      if (Math.abs(topDifference) > 2) {
        return topDifference;
      }
      const leftDifference = a.rect.left - b.rect.left;
      if (Math.abs(leftDifference) > 2) {
        return leftDifference;
      }
      return a.index - b.index;
    });

  return normalizeExtractedPdfText(
    textElements.map((entry) => entry.text).join(" "),
  );
}
