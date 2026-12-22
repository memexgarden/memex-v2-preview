// @vitest-environment jsdom
import { expect, it } from "vitest";
import { pushEmbedPdfHighlightAnnotations } from "./embedpdf-selector-rendering";
import { scrollEmbedPdfToSelector } from "./embedpdf-selector-scroll";
import { buildEmbedPdfAnnotationsFromMemexSelector } from "../embedpdf-annotations";
import {
  createAnnotationScope,
  DOCUMENT_ID,
  highlightAnnotation,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

function push(params: {
  document: ReturnType<typeof createAnnotationScope>;
  colorValue: string;
  isAnnotationReady?: boolean;
}): boolean {
  return pushEmbedPdfHighlightAnnotations({
    annotation: { forDocument: () => params.document.scope },
    documentId: DOCUMENT_ID,
    annotations: buildEmbedPdfAnnotationsFromMemexSelector({
      selector: textSelector(),
      colorValue: params.colorValue,
    }),
    isAnnotationReady: params.isAnnotationReady ?? true,
  });
}

it("waits until EmbedPDF has loaded the annotations", () => {
  const document = createAnnotationScope([]);
  expect(
    push({ document, colorValue: "#FDFF95", isAnnotationReady: false }),
  ).toBe(false);
  expect(document.ids()).toEqual([]);
});

it("creates a missing highlight once and then only updates its color", () => {
  const document = createAnnotationScope([]);
  expect(push({ document, colorValue: "#FDFF95" })).toBe(true);
  const ids = document.ids();
  expect(ids).toHaveLength(1);

  expect(push({ document, colorValue: "#A7E8FF" })).toBe(true);
  expect(document.ids()).toEqual(ids);
  expect(document.annotation(ids[0]!)).toMatchObject({
    strokeColor: "#A7E8FF",
  });
});

it("scrolls to the annotation of a selector and selects it", () => {
  const document = createAnnotationScope([highlightAnnotation()]);
  const scrolls: unknown[] = [];
  expect(
    scrollEmbedPdfToSelector({
      selector: textSelector(),
      annotation: document.scope,
      scroll: { scrollToPage: (target) => scrolls.push(target) },
    }),
  ).toBe(true);
  expect(document.selectedIds()).toEqual([SELECTOR_ID]);
  expect(scrolls).toEqual([
    {
      pageNumber: 3,
      pageCoordinates: { x: 10, y: 20 },
      behavior: "smooth",
      alignY: 10,
    },
  ]);
});

it("scrolls to the stored position when the annotation is not drawn yet", () => {
  const document = createAnnotationScope([]);
  const scrolls: Array<{ pageNumber: number }> = [];
  scrollEmbedPdfToSelector({
    selector: textSelector(),
    annotation: document.scope,
    scroll: { scrollToPage: (target) => scrolls.push(target) },
  });
  expect(scrolls.map((target) => target.pageNumber)).toEqual([3]);
  expect(document.selectedIds()).toEqual([]);
});
