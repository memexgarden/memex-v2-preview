import {
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
} from "@embedpdf/models";
import type {
  DrawingSelectorEntity,
  ImageSelectorEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { describe, expect, it } from "vitest";
import {
  buildEmbedPdfAnnotationsFromMemexSelector,
  nativeAnnotationToSelectors,
} from "./embedpdf-annotations";
import {
  highlightAnnotation,
  PDF_ID,
  rect,
  SELECTOR_ID,
  textSelector,
} from "./utils/test-fixtures/embedpdf-fakes";

const PAGE_SPACE = {
  coordinateSpace: "pdf-page",
  origin: "top-left",
  units: "points",
} as const;

type SelectorDescriptor = ReturnType<
  typeof nativeAnnotationToSelectors
>[number];

function imageSelector(selectors: SelectorDescriptor[]): ImageSelectorEntity {
  return {
    id: SELECTOR_ID,
    type: "selector",
    selector_type: "image",
    target_id: PDF_ID,
    description: "A figure",
    position: { selectors },
  } as unknown as ImageSelectorEntity;
}

function toNative(selector: SelectorDescriptor): PdfAnnotationObject {
  const [annotation, ...others] = buildEmbedPdfAnnotationsFromMemexSelector({
    selector: imageSelector([selector]),
    colorValue: "#FDFF95",
  });
  expect(others).toEqual([]);
  return annotation!;
}

/** A shape in PDF user space: the origin is the bottom left of the page. */
const LEGACY_SHAPE: SelectorDescriptor = {
  type: "ShapeSelector",
  anchor: "page",
  shape: { type: "rect", left: 60, top: 700, right: 10, bottom: 650 },
  view: { left: 0, top: 800, right: 600, bottom: 0 },
};

describe("native PDF annotations of Memex selectors", () => {
  it.each([
    [
      "rectangle",
      PdfAnnotationSubtype.SQUARE,
      {
        type: "rectangle",
        rect: rect(1, 2, 30, 40),
        rotation: 90,
        unrotatedRect: rect(1, 2, 40, 30),
      },
    ],
    [
      "ellipse",
      PdfAnnotationSubtype.CIRCLE,
      {
        type: "ellipse",
        rect: rect(1, 2, 30, 40),
        rotation: 0,
        unrotatedRect: undefined,
      },
    ],
    [
      "line",
      PdfAnnotationSubtype.LINE,
      { type: "line", start: { x: 5, y: 40 }, end: { x: 25, y: 10 } },
    ],
    [
      "polyline",
      PdfAnnotationSubtype.POLYLINE,
      {
        type: "polyline",
        points: [
          { x: 5, y: 40 },
          { x: 25, y: 10 },
        ],
      },
    ],
    [
      "polygon",
      PdfAnnotationSubtype.POLYGON,
      {
        type: "polygon",
        points: [
          { x: 5, y: 40 },
          { x: 25, y: 10 },
          { x: 7, y: 7 },
        ],
      },
    ],
  ] as const)("keeps a %s through EmbedPDF", (_name, subtype, shape) => {
    const selector = {
      type: "PageShapeSelector",
      ...PAGE_SPACE,
      pageIndex: 3,
      opacity: 0.5,
      shape:
        "points" in shape ? { ...shape, points: [...shape.points] } : shape,
    } satisfies SelectorDescriptor;

    const annotation = toNative(selector);

    expect(annotation).toMatchObject({
      id: SELECTOR_ID,
      type: subtype,
      strokeColor: "#FDFF95",
      strokeWidth: 4,
      custom: { memexSelectorId: SELECTOR_ID },
    });
    expect(nativeAnnotationToSelectors(annotation)).toEqual([
      { type: "PageSelector", index: 3 },
      selector,
    ]);
  });

  it("pads the bounds of a line with its stroke width", () => {
    const annotation = toNative({
      type: "PageShapeSelector",
      ...PAGE_SPACE,
      pageIndex: 0,
      shape: { type: "line", start: { x: 5, y: 40 }, end: { x: 25, y: 10 } },
    });

    expect(annotation.rect).toEqual(rect(1, 6, 28, 38));
  });

  it("keeps ink strokes through EmbedPDF", () => {
    const selector = {
      type: "InkSelector",
      ...PAGE_SPACE,
      pageIndex: 1,
      opacity: 0.4,
      strokes: [
        {
          points: [
            { x: 1, y: 2 },
            { x: 3, y: 4 },
          ],
          width: 6,
        },
      ],
    } satisfies SelectorDescriptor;

    const annotation = toNative(selector);

    expect(annotation.rect).toEqual(rect(-5, -4, 14, 14));
    expect(nativeAnnotationToSelectors(annotation)).toEqual([
      { type: "PageSelector", index: 1 },
      selector,
    ]);
  });

  it("gives an opaque ink highlighter stroke the highlighter opacity", () => {
    const annotation = highlightAnnotation({
      type: PdfAnnotationSubtype.INK,
      intent: "InkHighlight",
      strokeWidth: 10,
      inkList: [{ points: [{ x: 1, y: 2 }] }],
    });

    expect(nativeAnnotationToSelectors(annotation)[1]).toMatchObject({
      type: "InkSelector",
      opacity: 0.35,
    });
  });

  it.each([
    ["free-text", PdfAnnotationSubtype.FREETEXT],
    ["sticky-note", PdfAnnotationSubtype.TEXT],
    ["stamp", PdfAnnotationSubtype.STAMP],
  ] as const)("keeps a %s object through EmbedPDF", (objectType, subtype) => {
    const selector = {
      type: "PageObjectSelector",
      ...PAGE_SPACE,
      pageIndex: 4,
      objectType,
      rect: rect(1, 2, 3, 4),
      rotation: 10,
      unrotatedRect: rect(2, 2, 3, 4),
    } satisfies SelectorDescriptor;

    const annotation = toNative(selector);

    expect(annotation.type).toBe(subtype);
    expect(nativeAnnotationToSelectors(annotation)[1]).toEqual(selector);
  });

  it.each([
    ["underline", PdfAnnotationSubtype.UNDERLINE],
    ["strikeout", PdfAnnotationSubtype.STRIKEOUT],
    ["squiggly", PdfAnnotationSubtype.SQUIGGLY],
    ["highlight", PdfAnnotationSubtype.HIGHLIGHT],
    ["unknown", PdfAnnotationSubtype.HIGHLIGHT],
  ])("draws a text selector with the markup type %s", (markup, subtype) => {
    const selector = textSelector();
    const [annotation] = buildEmbedPdfAnnotationsFromMemexSelector({
      selector: {
        ...selector,
        position: { ...(selector.position as object), pdfMarkupType: markup },
      } as SelectorEntity,
      colorValue: "#FDFF95",
    });

    expect(annotation).toMatchObject({
      id: SELECTOR_ID,
      type: subtype,
      contents: "Attention is all you need",
    });
    expect(nativeAnnotationToSelectors(annotation!)).toEqual([
      { type: "TextQuoteSelector", exact: "Attention is all you need" },
      { type: "PageSelector", index: 2 },
      {
        type: "TextRegionSelector",
        regions: [
          { ...PAGE_SPACE, pageIndex: 2, rects: [rect(10, 20, 100, 12)] },
        ],
      },
    ]);
  });

  it("draws one annotation per page with the bounds of its rectangles", () => {
    const annotations = buildEmbedPdfAnnotationsFromMemexSelector({
      selector: imageSelector([
        {
          type: "TextRegionSelector",
          regions: [
            {
              ...PAGE_SPACE,
              pageIndex: 1,
              rects: [rect(10, 20, 30, 5), rect(5, 30, 10, 5)],
            },
            { ...PAGE_SPACE, pageIndex: 2, rects: [rect(1, 1, 1, 1)] },
            { ...PAGE_SPACE, pageIndex: 3, rects: [] },
          ],
        },
      ]),
      colorValue: "#FDFF95",
    });

    expect(annotations.map(({ id, rect }) => ({ id, rect }))).toEqual([
      { id: `${SELECTOR_ID}:1:0`, rect: rect(5, 20, 35, 15) },
      { id: `${SELECTOR_ID}:2:1`, rect: rect(1, 1, 1, 1) },
    ]);
  });

  it("converts an old bottom-left shape to the top-left page space", () => {
    const annotations = buildEmbedPdfAnnotationsFromMemexSelector({
      selector: imageSelector([
        { type: "PageSelector", index: 2 },
        LEGACY_SHAPE,
      ]),
      colorValue: "#FDFF95",
    });

    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toMatchObject({
      type: PdfAnnotationSubtype.SQUARE,
      pageIndex: 2,
      rect: rect(10, 100, 50, 50),
      contents: "A figure",
    });
  });

  it("does not convert the old shape when page geometry exists", () => {
    const annotations = buildEmbedPdfAnnotationsFromMemexSelector({
      selector: imageSelector([
        { type: "PageSelector", index: 2 },
        LEGACY_SHAPE,
        {
          type: "PageShapeSelector",
          ...PAGE_SPACE,
          pageIndex: 2,
          shape: { type: "rectangle", rect: rect(1, 2, 3, 4) },
        },
      ]),
      colorValue: "#FDFF95",
    });

    expect(annotations.map((annotation) => annotation.rect)).toEqual([
      rect(1, 2, 3, 4),
    ]);
  });

  it("converts old drawing strokes and drops strokes without a line", () => {
    const [ink] = buildEmbedPdfAnnotationsFromMemexSelector({
      selector: {
        ...imageSelector([{ type: "PageSelector", index: 0 }, LEGACY_SHAPE]),
        selector_type: "drawing",
        drawing: {
          opacity: 0.8,
          strokes: [
            {
              points: [
                { x: 10, y: 700 },
                { x: 20, y: 690 },
              ],
              width: 3,
            },
            { points: [{ x: 1, y: 1 }], width: 3 },
          ],
        },
      } as unknown as DrawingSelectorEntity,
      colorValue: "#FDFF95",
    });

    expect(ink).toMatchObject({
      type: PdfAnnotationSubtype.INK,
      inkList: [
        {
          points: [
            { x: 10, y: 100 },
            { x: 20, y: 110 },
          ],
        },
      ],
      strokeWidth: 3,
      opacity: 0.8,
    });
  });
});
