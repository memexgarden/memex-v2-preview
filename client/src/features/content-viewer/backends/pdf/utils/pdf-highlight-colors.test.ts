// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  getFocusedPdfSelectorColor,
  getPdfSelectionDefaultColor,
} from "./pdf-highlight-colors";
import { createReaderContext } from "./test-fixtures/embedpdf-fakes";

it("finds the default, a chosen and a matching highlight color", () => {
  const { context } = createReaderContext();
  expect(getPdfSelectionDefaultColor({ context })).toEqual({
    color: 1,
    colorValue: "#FDFF95",
  });
  expect(getPdfSelectionDefaultColor({ context, colorId: 3 })).toEqual({
    color: 3,
    colorValue: "#A7E8FF",
  });
  expect(
    getPdfSelectionDefaultColor({ context, colorValue: "#a7fbb2" }),
  ).toEqual({ color: 2, colorValue: "#A7FBB2" });
});

it("saturates and darkens the color of a focused highlight", () => {
  const requested: number[][] = [];
  const colorUtils = {
    parseRgb: (value: string) =>
      value === "rgb(1, 2, 3)" ? { r: 1, g: 2, b: 3 } : null,
    rgbToHsl: () => [120, 90, 5],
    hslToRgb: (h: number, s: number, l: number) => {
      requested.push([h, s, l]);
      return [9, 8, 7];
    },
  } as unknown as Parameters<
    typeof getFocusedPdfSelectorColor
  >[0]["colorUtils"];

  expect(
    getFocusedPdfSelectorColor({ colorValue: "rgb(1, 2, 3)", colorUtils }),
  ).toBe("rgb(9, 8, 7)");
  expect(requested).toEqual([[120, 100, 0]]);
  expect(getFocusedPdfSelectorColor({ colorValue: "red", colorUtils })).toBe(
    "red",
  );
});
