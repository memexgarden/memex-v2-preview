import type {
  DrawingSelectorEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type {
  InkSelector,
  PageObjectSelector,
  PageSelector,
  PageShapeSelector,
  Selector,
  ShapeSelector,
  TextRegionSelector,
} from "@/features/annotations/types";

export const PDF_PAGE_COORDINATE_SYSTEM = {
  coordinateSpace: "pdf-page",
  origin: "top-left",
  units: "points",
} as const;

export function getMemexSelectorDescriptors(selector: unknown): Selector[] {
  const position =
    selector != null && typeof selector === "object" && "position" in selector
      ? selector.position
      : null;
  const rawSelectors =
    position != null && typeof position === "object" && !Array.isArray(position)
      ? (position as { selectors?: unknown }).selectors
      : null;
  if (!Array.isArray(rawSelectors)) {
    return [];
  }

  return rawSelectors.filter(
    (descriptor): descriptor is Selector =>
      descriptor != null &&
      typeof descriptor === "object" &&
      "type" in descriptor &&
      typeof descriptor.type === "string",
  );
}

export function isTextRegionSelector(
  descriptor: Selector,
): descriptor is TextRegionSelector {
  return descriptor.type === "TextRegionSelector";
}

export function isPageShapeSelector(
  descriptor: Selector,
): descriptor is PageShapeSelector {
  return descriptor.type === "PageShapeSelector";
}

export function isInkSelector(descriptor: Selector): descriptor is InkSelector {
  return descriptor.type === "InkSelector";
}

export function isPageObjectSelector(
  descriptor: Selector,
): descriptor is PageObjectSelector {
  return descriptor.type === "PageObjectSelector";
}

function getPageSelectorIndex(selectors: Selector[]): number | null {
  const pageSelector = selectors.find(
    (descriptor): descriptor is PageSelector =>
      descriptor.type === "PageSelector" &&
      typeof descriptor.index === "number",
  );
  return pageSelector?.index ?? null;
}

function getLegacyShapeSelector(
  selectors: Selector[],
): ShapeSelector | undefined {
  return selectors.find(
    (descriptor): descriptor is ShapeSelector =>
      descriptor.type === "ShapeSelector",
  );
}

function hasModernPdfGeometrySelector(selectors: Selector[]): boolean {
  return selectors.some(
    (descriptor) =>
      descriptor.type === "TextRegionSelector" ||
      descriptor.type === "PageShapeSelector" ||
      descriptor.type === "InkSelector" ||
      descriptor.type === "PageObjectSelector",
  );
}

function legacyPdfYToTopLeftY(
  y: number,
  view: ShapeSelector["view"] | undefined,
): number {
  if (!view) {
    return y;
  }
  return view.top - y;
}

function legacyShapeSelectorToPageShapeSelector(params: {
  selector: ShapeSelector;
  pageIndex: number;
}): PageShapeSelector | null {
  if (params.selector.shape.type !== "rect") {
    return null;
  }

  const left = Math.min(
    params.selector.shape.left,
    params.selector.shape.right,
  );
  const right = Math.max(
    params.selector.shape.left,
    params.selector.shape.right,
  );
  const pdfTop = Math.max(
    params.selector.shape.top,
    params.selector.shape.bottom,
  );
  const pdfBottom = Math.min(
    params.selector.shape.top,
    params.selector.shape.bottom,
  );

  return {
    type: "PageShapeSelector",
    ...PDF_PAGE_COORDINATE_SYSTEM,
    pageIndex: params.pageIndex,
    shape: {
      type: "rectangle",
      rect: {
        origin: {
          x: left,
          y: legacyPdfYToTopLeftY(pdfTop, params.selector.view),
        },
        size: {
          width: right - left,
          height: pdfTop - pdfBottom,
        },
      },
    },
  };
}

function legacyDrawingStrokesToInkSelector(params: {
  selector: DrawingSelectorEntity;
  descriptors: Selector[];
  pageIndex: number;
}): InkSelector | null {
  const shapeSelector = getLegacyShapeSelector(params.descriptors);
  const strokes = params.selector.drawing.strokes
    .map((stroke) => ({
      points: stroke.points.map((point) => ({
        x: point.x,
        y: legacyPdfYToTopLeftY(point.y, shapeSelector?.view),
      })),
      width: stroke.width,
    }))
    .filter((stroke) => stroke.points.length >= 2);

  if (strokes.length === 0) {
    return null;
  }

  return {
    type: "InkSelector",
    ...PDF_PAGE_COORDINATE_SYSTEM,
    pageIndex: params.pageIndex,
    strokes,
  };
}

export function getRenderablePdfSelectorDescriptors(
  selector: SelectorEntity,
): Selector[] {
  const descriptors = getMemexSelectorDescriptors(selector);
  if (hasModernPdfGeometrySelector(descriptors)) {
    return descriptors;
  }

  const pageIndex = getPageSelectorIndex(descriptors);
  if (pageIndex == null) {
    return descriptors;
  }

  const legacyShapeSelector = getLegacyShapeSelector(descriptors);
  const convertedShapeSelector = legacyShapeSelector
    ? legacyShapeSelectorToPageShapeSelector({
        selector: legacyShapeSelector,
        pageIndex,
      })
    : null;

  if (selector.selector_type === "drawing") {
    const convertedInkSelector = legacyDrawingStrokesToInkSelector({
      selector,
      descriptors,
      pageIndex,
    });
    return [
      ...descriptors,
      ...(convertedInkSelector ? [convertedInkSelector] : []),
      ...(convertedShapeSelector ? [convertedShapeSelector] : []),
    ];
  }

  return [
    ...descriptors,
    ...(convertedShapeSelector ? [convertedShapeSelector] : []),
  ];
}
