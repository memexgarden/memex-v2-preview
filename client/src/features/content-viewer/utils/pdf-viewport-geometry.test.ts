// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  convertPdfRectToViewportRect,
  convertViewportRectToPdfRect,
  getManualImageSelectionRect,
  getMovedManualImageSelectionRect,
  getPointerPointInPage,
  padPdfViewportRect,
} from "./pdf-viewport-geometry";

function pageElement(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
  layoutWidth: number;
  layoutHeight: number;
}): HTMLElement {
  const element = document.createElement("div");
  element.getBoundingClientRect = () =>
    new DOMRect(rect.left, rect.top, rect.width, rect.height);
  Object.defineProperty(element, "offsetWidth", { value: rect.layoutWidth });
  Object.defineProperty(element, "offsetHeight", { value: rect.layoutHeight });
  return element;
}

describe("PDF viewport rectangles", () => {
  it("pads a rectangle on all sides and ignores an invalid padding", () => {
    const rect = { left: 10, top: 20, width: 30, height: 40 };
    expect(padPdfViewportRect(rect, 5)).toEqual({
      left: 5,
      top: 15,
      width: 40,
      height: 50,
    });
    expect(padPdfViewportRect(rect, -5)).toEqual(rect);
    expect(padPdfViewportRect(rect, Number.NaN)).toEqual(rect);
  });

  it("draws a selection rectangle in each drag direction", () => {
    expect(
      getManualImageSelectionRect({
        startPoint: { x: 50, y: 60 },
        currentPoint: { x: 20, y: 90 },
      }),
    ).toEqual({ left: 20, top: 60, width: 30, height: 30 });
  });

  it("keeps the size of a selection that the pointer moves", () => {
    expect(
      getManualImageSelectionRect({
        startPoint: { x: 0, y: 0 },
        currentPoint: { x: 100, y: 120 },
        moveLock: { width: 40, height: 50, pointerOffset: { x: 10, y: 20 } },
      }),
    ).toEqual({ left: 90, top: 100, width: 40, height: 50 });
  });

  it("keeps a moved selection inside the page", () => {
    const move = (x: number, y: number) =>
      getMovedManualImageSelectionRect({
        currentPoint: { x, y },
        pointerOffset: { x: 5, y: 5 },
        width: 40,
        height: 50,
        pageWidth: 200,
        pageHeight: 300,
      });
    expect(move(500, 500)).toEqual({
      left: 160,
      top: 250,
      width: 40,
      height: 50,
    });
    expect(move(0, 0)).toEqual({ left: 0, top: 0, width: 40, height: 50 });
  });

  it("converts between the PDF's bottom-up and the viewport's top-down rectangles", () => {
    const viewport = {
      convertToViewportPoint: (x: number, y: number): [number, number] => [
        x * 2,
        (800 - y) * 2,
      ],
      convertToPdfPoint: (x: number, y: number): [number, number] => [
        x / 2,
        800 - y / 2,
      ],
    };
    const pdfRect = { left: 10, right: 60, bottom: 700, top: 780 };
    const viewportRect = { left: 20, top: 40, width: 100, height: 160 };
    expect(convertPdfRectToViewportRect(pdfRect, viewport)).toEqual(
      viewportRect,
    );
    expect(convertViewportRectToPdfRect(viewportRect, viewport)).toEqual(
      pdfRect,
    );
  });
});

describe("pointer position in a page", () => {
  const page = pageElement({
    left: 100,
    top: 50,
    width: 400,
    height: 600,
    layoutWidth: 200,
    layoutHeight: 300,
  });

  it("removes the CSS scale of the page", () => {
    expect(
      getPointerPointInPage(
        { clientX: 300, clientY: 350, offsetX: 1, offsetY: 1 },
        page,
      ),
    ).toEqual({ x: 100, y: 150 });
  });

  it("uses the offset in the pointed element when the client point is outside the page", () => {
    const layer = pageElement({
      left: 120,
      top: 90,
      width: 50,
      height: 50,
      layoutWidth: 50,
      layoutHeight: 50,
    });
    expect(
      getPointerPointInPage(
        { clientX: 0, clientY: 0, offsetX: 10, offsetY: 20 },
        page,
        layer,
      ),
    ).toEqual({ x: 20, y: 40 });
  });
});
