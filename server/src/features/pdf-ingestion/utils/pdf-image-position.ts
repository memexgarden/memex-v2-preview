import type {
  PdfRect,
  PdfMatrix,
  PdfRasterImage,
  PdfPositionCandidates,
} from "../types";

const MAX_POSITION_VECTOR_METADATA_ENTRIES = 20;

export function rectToArray(rect: unknown): PdfRect | null {
  if (Array.isArray(rect) && rect.length >= 4) {
    return rect.slice(0, 4).map((value) => Number(value)) as PdfRect;
  }
  if (!rect || typeof rect !== "object") {
    return null;
  }

  const candidates = [
    ["x0", "y0", "x1", "y1"],
    ["x", "y", "width", "height"],
    [0, 1, 2, 3],
  ];
  for (const keys of candidates) {
    const values = keys.map((key) => Reflect.get(rect, key));
    if (values.every((value) => Number.isFinite(Number(value)))) {
      if (keys[2] === "width") {
        const [x, y, width, height] = values.map((value) => Number(value));
        return [x, y, x + width, y + height];
      }
      return values.map((value) => Number(value)) as PdfRect;
    }
  }

  return null;
}

export function matrixToArray(matrix: unknown): PdfMatrix | null {
  if (Array.isArray(matrix) && matrix.length >= 6) {
    return matrix.slice(0, 6).map((value) => Number(value)) as PdfMatrix;
  }
  if (!matrix || typeof matrix !== "object") {
    return null;
  }
  const values = ["a", "b", "c", "d", "e", "f"].map((key) =>
    Reflect.get(matrix, key),
  );
  if (values.every((value) => Number.isFinite(Number(value)))) {
    return values.map((value) => Number(value)) as PdfMatrix;
  }
  return null;
}

function normalizeBBox({
  bbox,
  pageBounds,
}: {
  bbox: PdfRect | null;
  pageBounds: PdfRect | null;
}) {
  if (!bbox || !pageBounds) {
    return null;
  }
  const [pageX0, pageY0, pageX1, pageY1] = pageBounds;
  const [x0, y0, x1, y1] = bbox;
  const pageWidth = pageX1 - pageX0;
  const pageHeight = pageY1 - pageY0;
  if (pageWidth === 0 || pageHeight === 0) {
    return null;
  }
  return {
    x: (x0 - pageX0) / pageWidth,
    y: (y0 - pageY0) / pageHeight,
    width: (x1 - x0) / pageWidth,
    height: (y1 - y0) / pageHeight,
  };
}

function rectsIntersect(left: PdfRect | null, right: PdfRect | null) {
  if (!left || !right) {
    return false;
  }
  return !(
    left[2] < right[0] ||
    right[2] < left[0] ||
    left[3] < right[1] ||
    right[3] < left[1]
  );
}

export function buildPdfImagePositionMetadata({
  positionCandidates,
  image,
  imageIndex,
}: {
  positionCandidates: PdfPositionCandidates;
  image: PdfRasterImage;
  imageIndex: number;
}) {
  const matchingDimensions = positionCandidates.imageBlocks.filter(
    (candidate) =>
      candidate.image_dimensions.width === image.width &&
      candidate.image_dimensions.height === image.height,
  );
  const matchedBlock =
    matchingDimensions[imageIndex - 1] ??
    positionCandidates.imageBlocks[imageIndex - 1] ??
    null;

  if (!matchedBlock) {
    return {
      source: "unmatched",
      page_bounds: positionCandidates.pageBounds,
      image_dimensions: {
        width: image.width,
        height: image.height,
      },
      match_strategy: "none",
      match_confidence: "none",
    };
  }

  const nearbyVectors = positionCandidates.vectors
    .filter((vector) => rectsIntersect(vector.bbox, matchedBlock.bbox))
    .slice(0, MAX_POSITION_VECTOR_METADATA_ENTRIES);

  return {
    source: "mupdf_structured_text",
    page_bounds: positionCandidates.pageBounds,
    bbox: matchedBlock.bbox,
    normalized_bbox: normalizeBBox({
      bbox: matchedBlock.bbox,
      pageBounds: positionCandidates.pageBounds,
    }),
    transform: matchedBlock.transform,
    image_dimensions: matchedBlock.image_dimensions,
    match_strategy:
      matchingDimensions.length > 0 ? "dimensions_and_order" : "order",
    match_confidence: matchingDimensions.length > 0 ? "high" : "medium",
    ...(nearbyVectors.length > 0 ? { nearby_vectors: nearbyVectors } : {}),
  };
}
