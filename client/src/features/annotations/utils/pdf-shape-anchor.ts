import { textInDOMRect } from "../anchoring/text-in-rect";
import type { Shape, ShapeAnchor } from "../types/annotator";
import type { PageSelector, Selector, ShapeSelector } from "../types/api";
import type { PDFPageProxy } from "../types/pdfjs";
import {
  createPageSelector,
  getContainingPageIndex,
  getPageView,
  getPDFViewer,
  getTextLayerFromPoint,
} from "./pdf-page-view";

function clamp(x: number, min: number, max: number): number {
  return Math.max(Math.min(x, max), min);
}

export async function anchorShape(
  pageSelector: PageSelector,
  shapeSelector: ShapeSelector,
): Promise<ShapeAnchor> {
  const viewer = getPDFViewer();
  if (
    typeof pageSelector.index !== "number" ||
    pageSelector.index < 0 ||
    pageSelector.index >= viewer.pagesCount
  ) {
    throw new Error("PDF page index is invalid");
  }

  const pageView = await getPageView(pageSelector.index);
  const anchor = pageView.div;
  const viewport = pageView.viewport;

  const clampCoord = (coord: number) => clamp(coord, 0, 1);

  // Map the user-space coordinates of the shape to coordinates relative to the
  // PDF page container, where the top-left is (0, 0) and the bottom right is
  // (1, 1).
  let shape: Shape;
  switch (shapeSelector.shape.type) {
    case "rect":
      {
        const s = shapeSelector.shape;
        let [left, top] = viewport.convertToViewportPoint(s.left, s.top);
        let [right, bottom] = viewport.convertToViewportPoint(
          s.right,
          s.bottom,
        );
        if (right < left) {
          [left, right] = [right, left];
        }
        if (bottom < top) {
          [top, bottom] = [bottom, top];
        }
        shape = {
          type: "rect",
          left: clampCoord(left / viewport.width),
          top: clampCoord(top / viewport.height),
          right: clampCoord(right / viewport.width),
          bottom: clampCoord(bottom / viewport.height),
        };
      }
      break;
    case "point":
      {
        const s = shapeSelector.shape;
        const [x, y] = pageView.viewport.convertToViewportPoint(s.x, s.y);
        shape = {
          type: "point",
          x: clampCoord(x / viewport.width),
          y: clampCoord(y / viewport.height),
        };
      }
      break;
    default:
      throw new Error("Unsupported shape in shape selector");
  }

  return {
    anchor,
    shape,
    coordinates: "anchor",
  };
}

type PDFPoint = {
  pageIndex: number;
  x: number;
  y: number;
};

/**
 * Map a point in viewport coordinates to a point in PDF user space coordinates.
 *
 * Returns `null` if the specified viewport coordinates are not in any PDF page.
 */
async function mapViewportToPDF(
  x: number,
  y: number,
): Promise<PDFPoint | null> {
  const elements = document.elementsFromPoint(x, y);
  for (const el of elements) {
    if (!el.classList.contains("page")) {
      continue;
    }
    const pageIndex = getContainingPageIndex(el);

    const pageStyle = getComputedStyle(el);
    const leftBorder = parseFloat(pageStyle.borderLeftWidth);
    const topBorder = parseFloat(pageStyle.borderTopWidth);

    const pageViewRect = el.getBoundingClientRect();
    const pageViewX = x - pageViewRect.left - leftBorder;
    const pageViewY = y - pageViewRect.top - topBorder;
    const pdfPageView = await getPageView(pageIndex);
    const [userX, userY] = pdfPageView.getPagePoint(pageViewX, pageViewY);

    return {
      pageIndex,
      x: userX,
      y: userY,
    };
  }
  return null;
}

export async function describeShape(shape: Shape): Promise<Selector[]> {
  const pageBoundingBox = (page: PDFPageProxy) => {
    const [viewLeft, viewBottom, viewRight, viewTop] = page.view;
    return {
      left: viewLeft,
      top: viewTop,
      right: viewRight,
      bottom: viewBottom,
    };
  };

  const textFromRect = (textLayer: HTMLElement, rect: DOMRect) => {
    // Set a limit on how much text is included in thumbnails, to avoid shape
    // selector objects becoming too large.
    const maxTextLen = 256;
    return textInDOMRect(textLayer, rect).slice(0, maxTextLen);
  };

  switch (shape.type) {
    case "rect": {
      const [topLeft, bottomRight] = await Promise.all([
        mapViewportToPDF(shape.left, shape.top),
        mapViewportToPDF(shape.right, shape.bottom),
      ]);
      if (!topLeft) {
        throw new Error("Top-left point is not in a page");
      }
      if (!bottomRight) {
        throw new Error("Bottom-right point is not in a page");
      }

      if (topLeft.pageIndex !== bottomRight.pageIndex) {
        throw new Error("Shape must start and end on same page");
      }

      const pageView = await getPageView(topLeft.pageIndex);
      const pdfRect = {
        type: "rect",
        left: topLeft.x,
        top: topLeft.y,
        right: bottomRight.x,
        bottom: bottomRight.y,
      } as const;

      const textLayer = getTextLayerFromPoint(shape.left, shape.top);
      let text;
      if (textLayer) {
        const rect = new DOMRect(
          shape.left,
          shape.top,
          shape.right - shape.left,
          shape.bottom - shape.top,
        );
        text = textFromRect(textLayer, rect);
      }

      return [
        createPageSelector(pageView, topLeft.pageIndex),
        {
          type: "ShapeSelector",
          anchor: "page",
          shape: pdfRect,
          view: pageBoundingBox(pageView.pdfPage),
          text,
        },
      ];
    }
    case "point": {
      const point = await mapViewportToPDF(shape.x, shape.y);
      if (!point) {
        throw new Error("Point is not in a page");
      }

      const textLayer = getTextLayerFromPoint(shape.x, shape.y);
      let text;
      if (textLayer) {
        const rect = new DOMRect(shape.x, shape.y, 1, 1);
        text = textFromRect(textLayer, rect);
      }

      const pageView = await getPageView(point.pageIndex);
      return [
        createPageSelector(pageView, point.pageIndex),
        {
          type: "ShapeSelector",
          anchor: "page",
          shape: {
            type: "point",
            x: point.x,
            y: point.y,
          },
          text,
          view: pageBoundingBox(pageView.pdfPage),
        },
      ];
    }
    default:
      throw new Error("Unsupported shape");
  }
}
