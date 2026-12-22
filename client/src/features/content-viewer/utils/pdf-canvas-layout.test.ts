// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  getPdfCanvasOutputScale,
  isPdfResizeLayoutLocked,
  shouldUpdatePdfContainerWidth,
} from "./pdf-canvas-layout";

describe("PDF canvas layout", () => {
  it("uses the device pixel ratio for a small page", () => {
    expect(
      getPdfCanvasOutputScale({
        viewportWidth: 600,
        viewportHeight: 800,
        devicePixelRatio: 2,
      }),
    ).toEqual({ sx: 2, sy: 2, transform: [2, 0, 0, 2, 0, 0] });
  });

  it("sends no transform at a scale of one", () => {
    expect(
      getPdfCanvasOutputScale({
        viewportWidth: 600,
        viewportHeight: 800,
        devicePixelRatio: 1,
      }),
    ).toEqual({ sx: 1, sy: 1, transform: undefined });
  });

  it("limits the longest side of a large page to 4096 pixels", () => {
    const scale = getPdfCanvasOutputScale({
      viewportWidth: 1000,
      viewportHeight: 8192,
      devicePixelRatio: 3,
    });
    expect(scale.sy * 8192).toBe(4096);
  });

  it("updates the width for a change of at least one pixel", () => {
    expect(shouldUpdatePdfContainerWidth(null, 400)).toBe(true);
    expect(shouldUpdatePdfContainerWidth(400, 400.5)).toBe(false);
    expect(shouldUpdatePdfContainerWidth(400, 401)).toBe(true);
    expect(shouldUpdatePdfContainerWidth(400, Number.NaN)).toBe(false);
  });

  it("finds the resize lock on an ancestor", () => {
    document.body.innerHTML =
      '<div data-pdf-resize-locked="true"><p id="locked"></p></div><p id="free"></p>';
    expect(isPdfResizeLayoutLocked(document.querySelector("#locked")!)).toBe(
      true,
    );
    expect(isPdfResizeLayoutLocked(document.querySelector("#free")!)).toBe(
      false,
    );
  });
});
