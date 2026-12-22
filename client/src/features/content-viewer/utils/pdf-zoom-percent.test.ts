// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  clampPdfZoomPercent,
  parsePdfZoomPercentInput,
} from "./pdf-zoom-percent";

it("keeps the zoom between 25 and 400 percent", () => {
  expect(clampPdfZoomPercent(10)).toBe(25);
  expect(clampPdfZoomPercent(133.4)).toBe(133);
  expect(clampPdfZoomPercent(900)).toBe(400);
  expect(clampPdfZoomPercent(Number.NaN)).toBe(100);
});

it("reads a typed zoom with or without a percent sign", () => {
  expect(parsePdfZoomPercentInput(" 150% ")).toBe(150);
  expect(parsePdfZoomPercentInput("9000")).toBe(400);
  expect(parsePdfZoomPercentInput("%")).toBeNull();
  expect(parsePdfZoomPercentInput("wide")).toBeNull();
});
