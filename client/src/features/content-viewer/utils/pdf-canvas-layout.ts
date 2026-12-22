const PDF_CANVAS_MAX_DIMENSION = 4096;
const PDF_CANVAS_MAX_PIXELS = PDF_CANVAS_MAX_DIMENSION ** 2;
type PdfCanvasOutputScale = {
  sx: number;
  sy: number;
  transform?: [number, 0, 0, number, 0, 0];
};

export function getPdfCanvasOutputScale(params: {
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio?: number;
}): PdfCanvasOutputScale {
  const devicePixelRatio = Math.max(
    1,
    Number.isFinite(params.devicePixelRatio ?? NaN)
      ? params.devicePixelRatio!
      : window.devicePixelRatio || 1,
  );
  const maxPixelScale =
    params.viewportWidth > 0 && params.viewportHeight > 0
      ? Math.sqrt(
          PDF_CANVAS_MAX_PIXELS /
            (params.viewportWidth * params.viewportHeight),
        )
      : devicePixelRatio;
  const maxDimensionScale =
    params.viewportWidth > 0 && params.viewportHeight > 0
      ? Math.min(
          PDF_CANVAS_MAX_DIMENSION / params.viewportWidth,
          PDF_CANVAS_MAX_DIMENSION / params.viewportHeight,
        )
      : devicePixelRatio;
  const scale = Math.min(devicePixelRatio, maxPixelScale, maxDimensionScale);

  return {
    sx: scale,
    sy: scale,
    transform: scale === 1 ? undefined : [scale, 0, 0, scale, 0, 0],
  };
}

export function shouldUpdatePdfContainerWidth(
  currentWidth: number | null,
  nextWidth: number,
): boolean {
  return (
    Number.isFinite(nextWidth) &&
    (currentWidth == null || Math.abs(currentWidth - nextWidth) >= 1)
  );
}

export function isPdfResizeLayoutLocked(element: Element): boolean {
  return element.closest("[data-pdf-resize-locked='true']") != null;
}
