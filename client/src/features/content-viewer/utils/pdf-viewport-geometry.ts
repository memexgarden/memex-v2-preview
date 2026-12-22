type PdfViewportPoint = {
  x: number;
  y: number;
};

type PdfViewportRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type PdfRect = {
  left: number;
  right: number;
  bottom: number;
  top: number;
};

type PdfViewportLike = {
  convertToPdfPoint(x: number, y: number): [number, number];
  convertToViewportPoint(x: number, y: number): [number, number];
};

type ManualImageSelectionMoveLock = {
  width: number;
  height: number;
  pointerOffset: PdfViewportPoint;
};

export function padPdfViewportRect(
  rect: PdfViewportRect,
  padding: number,
): PdfViewportRect {
  const normalizedPadding =
    Number.isFinite(padding) && padding > 0 ? padding : 0;

  return {
    left: rect.left - normalizedPadding,
    top: rect.top - normalizedPadding,
    width: rect.width + normalizedPadding * 2,
    height: rect.height + normalizedPadding * 2,
  };
}

export function getManualImageSelectionRect(params: {
  startPoint: PdfViewportPoint;
  currentPoint: PdfViewportPoint;
  moveLock?: ManualImageSelectionMoveLock | null;
}): PdfViewportRect {
  if (params.moveLock) {
    return {
      left: params.currentPoint.x - params.moveLock.pointerOffset.x,
      top: params.currentPoint.y - params.moveLock.pointerOffset.y,
      width: params.moveLock.width,
      height: params.moveLock.height,
    };
  }

  const left = Math.min(params.startPoint.x, params.currentPoint.x);
  const top = Math.min(params.startPoint.y, params.currentPoint.y);

  return {
    left,
    top,
    width: Math.abs(params.currentPoint.x - params.startPoint.x),
    height: Math.abs(params.currentPoint.y - params.startPoint.y),
  };
}

export function getMovedManualImageSelectionRect(params: {
  currentPoint: PdfViewportPoint;
  pointerOffset: PdfViewportPoint;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
}): PdfViewportRect {
  const left = params.currentPoint.x - params.pointerOffset.x;
  const top = params.currentPoint.y - params.pointerOffset.y;
  const maxLeft = Math.max(0, params.pageWidth - params.width);
  const maxTop = Math.max(0, params.pageHeight - params.height);

  return {
    left: Math.min(maxLeft, Math.max(0, left)),
    top: Math.min(maxTop, Math.max(0, top)),
    width: params.width,
    height: params.height,
  };
}

export function convertPdfRectToViewportRect(
  rect: PdfRect,
  viewport: PdfViewportLike,
): PdfViewportRect {
  const [firstX, firstY] = viewport.convertToViewportPoint(rect.left, rect.top);
  const [secondX, secondY] = viewport.convertToViewportPoint(
    rect.right,
    rect.bottom,
  );
  const left = Math.min(firstX, secondX);
  const top = Math.min(firstY, secondY);
  const right = Math.max(firstX, secondX);
  const bottom = Math.max(firstY, secondY);

  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
  };
}

export function convertViewportRectToPdfRect(
  rect: PdfViewportRect,
  viewport: PdfViewportLike,
): PdfRect {
  const [firstX, firstY] = viewport.convertToPdfPoint(rect.left, rect.top);
  const [secondX, secondY] = viewport.convertToPdfPoint(
    rect.left + rect.width,
    rect.top + rect.height,
  );

  return {
    left: Math.min(firstX, secondX),
    right: Math.max(firstX, secondX),
    bottom: Math.min(firstY, secondY),
    top: Math.max(firstY, secondY),
  };
}

function isPointInsideRect(params: {
  point: PdfViewportPoint;
  width: number;
  height: number;
  tolerancePx?: number;
}): boolean {
  const tolerancePx = params.tolerancePx ?? 0;

  return (
    params.point.x >= -tolerancePx &&
    params.point.y >= -tolerancePx &&
    params.point.x <= params.width + tolerancePx &&
    params.point.y <= params.height + tolerancePx
  );
}

export function getPointerPointInPage(
  event: Pick<PointerEvent, "clientX" | "clientY" | "offsetX" | "offsetY">,
  pageElement: HTMLElement,
  pointElement: HTMLElement = pageElement,
): PdfViewportPoint {
  const pageRect = pageElement.getBoundingClientRect();
  const pageWidth = pageElement.offsetWidth || pageRect.width;
  const pageHeight = pageElement.offsetHeight || pageRect.height;
  const clientPoint = {
    x: event.clientX,
    y: event.clientY,
  };
  if (
    Number.isFinite(clientPoint.x) &&
    Number.isFinite(clientPoint.y) &&
    pageRect.width > 0 &&
    pageRect.height > 0 &&
    pageWidth > 0 &&
    pageHeight > 0 &&
    isPointInsideRect({
      point: {
        x: clientPoint.x - pageRect.left,
        y: clientPoint.y - pageRect.top,
      },
      width: pageRect.width,
      height: pageRect.height,
      tolerancePx: 8,
    })
  ) {
    return {
      x: ((clientPoint.x - pageRect.left) * pageWidth) / pageRect.width,
      y: ((clientPoint.y - pageRect.top) * pageHeight) / pageRect.height,
    };
  }

  const pointElementRect = pointElement.getBoundingClientRect();
  const pointElementWidth = pointElement.offsetWidth || pointElementRect.width;
  const pointElementHeight =
    pointElement.offsetHeight || pointElementRect.height;
  const offsetPoint = {
    x: event.offsetX,
    y: event.offsetY,
  };
  if (
    Number.isFinite(offsetPoint.x) &&
    Number.isFinite(offsetPoint.y) &&
    pointElementWidth > 0 &&
    pointElementHeight > 0 &&
    pageRect.width > 0 &&
    pageRect.height > 0 &&
    isPointInsideRect({
      point: offsetPoint,
      width: pointElementWidth,
      height: pointElementHeight,
      tolerancePx: 8,
    })
  ) {
    return {
      x:
        offsetPoint.x +
        ((pointElementRect.left - pageRect.left) * pageWidth) / pageRect.width,
      y:
        offsetPoint.y +
        ((pointElementRect.top - pageRect.top) * pageHeight) / pageRect.height,
    };
  }

  return {
    x: event.clientX - pageRect.left,
    y: event.clientY - pageRect.top,
  };
}
