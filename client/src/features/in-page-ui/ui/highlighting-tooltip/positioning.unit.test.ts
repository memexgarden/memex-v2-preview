import { describe, expect, it } from "vitest";
import { getHighlightingTooltipPlacement } from "./positioning";

function makeWindow(options: {
  userAgent: string;
  innerHeight: number;
  platform?: string;
  maxTouchPoints?: number;
}): Window {
  return {
    innerHeight: options.innerHeight,
    navigator: {
      userAgent: options.userAgent,
      platform: options.platform ?? "",
      maxTouchPoints: options.maxTouchPoints ?? 0,
    },
  } as unknown as Window;
}

describe("getHighlightingTooltipPlacement", () => {
  const iphoneWindow = makeWindow({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15",
    innerHeight: 956,
  });

  const ipadDesktopUaWindow = makeWindow({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 5,
    innerHeight: 1024,
  });

  const androidWindow = makeWindow({
    userAgent:
      "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Mobile Safari/537.36",
    innerHeight: 915,
  });

  const desktopWindow = makeWindow({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/135.0.0.0",
    platform: "MacIntel",
    maxTouchPoints: 0,
    innerHeight: 900,
  });

  it("places text selection tooltip above on iOS when selection center is in the upper half", () => {
    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: iphoneWindow,
        selectionRect: { top: 315, bottom: 392 },
      }),
    ).toBe("top");

    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: ipadDesktopUaWindow,
        selectionRect: { top: 200, bottom: 240 },
      }),
    ).toBe("top");
  });

  it("places text selection tooltip below on iOS when selection center is in the lower half", () => {
    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: iphoneWindow,
        selectionRect: { top: 620, bottom: 660 },
      }),
    ).toBe("bottom");

    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: iphoneWindow,
        selectionRect: { top: 478, bottom: 478 },
      }),
    ).toBe("bottom");
  });

  it("keeps bottom placement for non-text selections and non-iOS browsers", () => {
    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: false,
        ownerWindow: iphoneWindow,
        selectionRect: { top: 100, bottom: 140 },
      }),
    ).toBe("bottom");

    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: androidWindow,
        selectionRect: { top: 100, bottom: 140 },
      }),
    ).toBe("bottom");

    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: desktopWindow,
        selectionRect: { top: 100, bottom: 140 },
      }),
    ).toBe("bottom");
  });
});
