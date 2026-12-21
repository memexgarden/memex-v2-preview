import {
  positionSelectionOverlay,
  type SelectionAnchor,
} from "@/features/core/ui/components/overlay/selection-position";
import type { VirtualAnchor } from "@/features/core/ui/components/overlay";
import type { FloatingTooltipStyle } from "./floating-style-types";

type RangeClientRects = ReturnType<
  NonNullable<VirtualAnchor["getClientRects"]>
>;
type ReferenceRect = ReturnType<VirtualAnchor["getBoundingClientRect"]>;

type RangeLike = {
  getBoundingClientRect: Range["getBoundingClientRect"];
  getClientRects: () => RangeClientRects;
  commonAncestorContainer?: Node;
};

function isIosTouchWindow(ownerWindow: Window | undefined): boolean {
  if (!ownerWindow) {
    return false;
  }
  const userAgent = ownerWindow.navigator?.userAgent ?? "";
  return (
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (ownerWindow.navigator?.platform === "MacIntel" &&
      (ownerWindow.navigator?.maxTouchPoints ?? 0) > 1)
  );
}

export function getHighlightingTooltipPlacement(params: {
  isDrawingSelector: boolean;
  isImageSelector: boolean;
  isPendingPdfImageSelection: boolean;
  isTextSelection?: boolean;
  ownerWindow?: Window;
  selectionRect?: Pick<ReferenceRect, "top" | "bottom">;
}): "top" | "bottom" {
  // iOS 26+ places the native Copy / Look Up edit menu on whichever side of
  // the selection has more room inside the WebView (below in the upper half,
  // above in the lower half). Placing Memex's toolbar on the opposite side
  // keeps taps clear of the native menu.
  if (
    params.isTextSelection &&
    isIosTouchWindow(params.ownerWindow) &&
    params.selectionRect != null &&
    params.ownerWindow != null &&
    (params.selectionRect.top + params.selectionRect.bottom) / 2 <
      params.ownerWindow.innerHeight / 2
  ) {
    return "top";
  }
  return "bottom";
}

export async function computeHighlightingTooltipStyles(params: {
  reference: SelectionAnchor;
  floatingElement: HTMLElement;
  selectorType?: string;
  isPendingPdfImageSelection: boolean;
  ownerWindow: Window;
}): Promise<FloatingTooltipStyle> {
  const result = await positionSelectionOverlay(
    params.reference,
    params.floatingElement,
    getHighlightingTooltipPlacement({
      isDrawingSelector: params.selectorType === "drawing",
      isImageSelector: params.selectorType === "image",
      isPendingPdfImageSelection: params.isPendingPdfImageSelection,
      isTextSelection:
        params.selectorType == null && !params.isPendingPdfImageSelection,
      ownerWindow: params.ownerWindow,
      selectionRect: params.reference.getBoundingClientRect(),
    }),
  );
  return {
    position: result.strategy,
    left: 0,
    top: 0,
    transform: `translate(${result.x}px, ${result.y}px)`,
  };
}

export function getSelectionRangeContextElement(
  range: RangeLike,
): Element | undefined {
  const contextNode = range.commonAncestorContainer;

  if (!contextNode) {
    return undefined;
  }

  if (contextNode.nodeType === 1) {
    return contextNode as Element;
  }

  return contextNode.parentElement ?? undefined;
}

function getBottomSelectionRect(range: RangeLike): ReferenceRect {
  const clientRects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 || rect.height > 0,
  );

  if (clientRects.length === 0) {
    return range.getBoundingClientRect();
  }

  return clientRects.reduce((bottomRect, rect) =>
    rect.bottom > bottomRect.bottom ? rect : bottomRect,
  );
}

export function createSelectionRangeVirtualElement(
  range: RangeLike,
  includeAllLines = false,
): VirtualAnchor {
  const contextElement = getSelectionRangeContextElement(range);

  // Inline positioning needs both ends of a wrapped selection when it
  // flips from below the last line to above the first.
  if (includeAllLines) {
    return {
      getBoundingClientRect: () => range.getBoundingClientRect(),
      getClientRects: () => range.getClientRects(),
      ...(contextElement ? { contextElement } : {}),
    };
  }

  return {
    getBoundingClientRect: () => getBottomSelectionRect(range),
    getClientRects: () => [getBottomSelectionRect(range)],
    ...(contextElement ? { contextElement } : {}),
  };
}
