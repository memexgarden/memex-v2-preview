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
  const iphoneIos26Window = makeWindow({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1",
    innerHeight: 956,
  });

  const iphoneIos26FrozenOsSafariWindow = makeWindow({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
    innerHeight: 956,
  });

  const iphoneIos27Window = makeWindow({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15",
    innerHeight: 956,
  });

  const ipadIos26DesktopUaWindow = makeWindow({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1",
    platform: "MacIntel",
    maxTouchPoints: 5,
    innerHeight: 1024,
  });

  const iphoneIos18Window = makeWindow({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1",
    innerHeight: 956,
  });

  const iphoneIos16Window = makeWindow({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1",
    innerHeight: 844,
  });

  const ipadIos18DesktopUaWindow = makeWindow({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
    platform: "MacIntel",
    maxTouchPoints: 5,
    innerHeight: 1024,
  });

  const ipadUnknownVersionDesktopUaWindow = makeWindow({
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

  it("places text selection tooltip above on iOS 26+ when selection center is in the upper half", () => {
    for (const ownerWindow of [
      iphoneIos26Window,
      iphoneIos26FrozenOsSafariWindow,
      iphoneIos27Window,
      ipadIos26DesktopUaWindow,
    ]) {
      expect(
        getHighlightingTooltipPlacement({
          isDrawingSelector: false,
          isImageSelector: false,
          isPendingPdfImageSelection: false,
          isTextSelection: true,
          ownerWindow,
          selectionRect: { top: 200, bottom: 240 },
        }),
      ).toBe("top");
    }
  });

  it("keeps bottom placement on iOS versions below 26 and when iPad version is unknown", () => {
    for (const ownerWindow of [
      iphoneIos18Window,
      iphoneIos16Window,
      ipadIos18DesktopUaWindow,
      ipadUnknownVersionDesktopUaWindow,
    ]) {
      expect(
        getHighlightingTooltipPlacement({
          isDrawingSelector: false,
          isImageSelector: false,
          isPendingPdfImageSelection: false,
          isTextSelection: true,
          ownerWindow,
          selectionRect: { top: 200, bottom: 240 },
        }),
      ).toBe("bottom");
    }
  });

  it("places text selection tooltip below on iOS 26+ when selection center is in the lower half", () => {
    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: iphoneIos26Window,
        selectionRect: { top: 620, bottom: 660 },
      }),
    ).toBe("bottom");

    expect(
      getHighlightingTooltipPlacement({
        isDrawingSelector: false,
        isImageSelector: false,
        isPendingPdfImageSelection: false,
        isTextSelection: true,
        ownerWindow: iphoneIos26Window,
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
        ownerWindow: iphoneIos26Window,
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
