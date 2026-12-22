// @vitest-environment jsdom
import { PdfAnnotationSubtype } from "@embedpdf/models";
import { expect, it } from "vitest";
import {
  deleteEmbedPdfSelectorAnnotations,
  syncEmbedPdfAnnotationMemexSelectorIds,
  syncFocusedEmbedPdfSelectorColors,
  updateEmbedPdfSelectorAnnotationsColor,
  updateSelectedEmbedPdfSelectorAnnotationsColor,
  updateSelectedEmbedPdfTextMarkupStyle,
} from "./embedpdf-annotation-updates";
import {
  createAnnotationScope,
  createReaderContext,
  DOCUMENT_ID,
  highlightAnnotation,
  OTHER_SELECTOR_ID,
  rectangleAnnotation,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

it("recolors each annotation of a selector and no other", () => {
  const document = createAnnotationScope([
    highlightAnnotation({
      id: "part-1",
      custom: { memexSelectorId: SELECTOR_ID },
    }),
    highlightAnnotation({ id: OTHER_SELECTOR_ID }),
  ]);
  expect(
    updateEmbedPdfSelectorAnnotationsColor({
      annotation: document.scope,
      selectorId: SELECTOR_ID,
      color: "#A7E8FF",
    }),
  ).toBe(true);
  expect(document.annotation("part-1")).toMatchObject({
    color: "#A7E8FF",
    strokeColor: "#A7E8FF",
  });
  expect(document.annotation(OTHER_SELECTOR_ID)).toMatchObject({
    color: "#FDFF95",
  });
});

it("keeps the fill of a rectangle transparent when its color changes", () => {
  const document = createAnnotationScope(
    [rectangleAnnotation()],
    [SELECTOR_ID],
  );
  expect(
    updateSelectedEmbedPdfSelectorAnnotationsColor({
      annotation: document.scope,
      contentEntities: { [SELECTOR_ID]: textSelector() },
      selectorId: SELECTOR_ID,
      color: "#A7E8FF",
    }),
  ).toBe(true);
  expect(document.annotation(SELECTOR_ID)).toMatchObject({
    color: "transparent",
    strokeColor: "#A7E8FF",
  });
});

it("changes the markup style of selected text only", () => {
  const document = createAnnotationScope(
    [highlightAnnotation(), rectangleAnnotation({ id: OTHER_SELECTOR_ID })],
    [SELECTOR_ID, OTHER_SELECTOR_ID],
  );
  expect(
    updateSelectedEmbedPdfTextMarkupStyle({
      annotation: document.scope,
      style: "underline",
    }),
  ).toBe(true);
  expect(document.annotation(SELECTOR_ID).type).toBe(
    PdfAnnotationSubtype.UNDERLINE,
  );
  expect(document.annotation(OTHER_SELECTOR_ID).type).toBe(
    PdfAnnotationSubtype.SQUARE,
  );
});

it("deletes the annotations of one selector", () => {
  const document = createAnnotationScope([
    highlightAnnotation(),
    highlightAnnotation({ id: OTHER_SELECTOR_ID }),
  ]);
  const remove = () =>
    deleteEmbedPdfSelectorAnnotations({
      annotation: document.scope,
      selectorId: SELECTOR_ID,
    });
  expect(remove()).toBe(true);
  expect(document.ids()).toEqual([OTHER_SELECTOR_ID]);
  expect(remove()).toBe(false);
});

it("records the stored selector on an annotation and keeps its other data", () => {
  const annotation = highlightAnnotation({
    id: "native-1",
    custom: { text: "Attention" },
  });
  const document = createAnnotationScope([annotation]);
  syncEmbedPdfAnnotationMemexSelectorIds({
    annotation: { forDocument: () => document.scope },
    documentId: DOCUMENT_ID,
    annotations: [annotation],
    selectorId: SELECTOR_ID,
  });
  expect(document.annotation("native-1").custom).toEqual({
    text: "Attention",
    memexSelectorId: SELECTOR_ID,
  });
});

it("moves the focus color from the previous selector to the next one", () => {
  const document = createAnnotationScope([
    highlightAnnotation({ color: "focused", strokeColor: "focused" }),
    highlightAnnotation({ id: OTHER_SELECTOR_ID }),
  ]);
  const { context } = createReaderContext();
  syncFocusedEmbedPdfSelectorColors({
    annotation: document.scope,
    previousFocusedSelectorIds: new Set([SELECTOR_ID]),
    nextFocusedSelectorIds: new Set([OTHER_SELECTOR_ID]),
    contentEntities: {
      [SELECTOR_ID]: textSelector(),
      [OTHER_SELECTOR_ID]: textSelector({ id: OTHER_SELECTOR_ID, color: 2 }),
    },
    context,
    colorUtils: {
      parseRgb: () => ({ r: 0, g: 0, b: 0 }),
      rgbToHsl: () => [0, 0, 50],
      hslToRgb: () => [1, 2, 3],
    } as unknown as Parameters<
      typeof syncFocusedEmbedPdfSelectorColors
    >[0]["colorUtils"],
  });
  expect(document.annotation(SELECTOR_ID).color).toBe("#FDFF95");
  expect(document.annotation(OTHER_SELECTOR_ID).color).toBe("rgb(1, 2, 3)");
});
