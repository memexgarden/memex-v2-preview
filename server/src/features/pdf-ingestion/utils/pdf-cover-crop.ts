import type { PdfCoverCrop } from "../types";
import {
  PDF_COVER_ASPECT_RATIO,
  PDF_COVER_WHITE_PIXEL_THRESHOLD,
  PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_RATIO,
  PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_PIXELS,
  PDF_COVER_TOP_WHITESPACE_MIN_RATIO,
  PDF_COVER_TOP_WHITESPACE_PADDING_PX,
} from "./pdf-cover-constants";

export function buildPdfCoverTopCrop(params: {
  width: number;
  height: number;
  aspectRatio?: number;
  topOffset?: number;
}): PdfCoverCrop {
  const sourceWidth = Math.max(1, Math.floor(params.width));
  const sourceHeight = Math.max(1, Math.floor(params.height));
  const aspectRatio = params.aspectRatio ?? PDF_COVER_ASPECT_RATIO;
  const sourceAspectRatio = sourceWidth / sourceHeight;

  if (sourceAspectRatio >= aspectRatio) {
    const cropWidth = Math.max(1, Math.floor(sourceHeight * aspectRatio));
    const x = Math.floor((sourceWidth - cropWidth) / 2);
    return {
      x,
      y: 0,
      width: cropWidth,
      height: sourceHeight,
      points: [
        [x, 0],
        [x + cropWidth, 0],
        [x + cropWidth, sourceHeight],
        [x, sourceHeight],
      ],
    };
  }

  const cropHeight = Math.max(1, Math.floor(sourceWidth / aspectRatio));
  const maxY = Math.max(0, sourceHeight - cropHeight);
  const y = Math.min(maxY, Math.max(0, Math.floor(params.topOffset ?? 0)));
  return {
    x: 0,
    y,
    width: sourceWidth,
    height: cropHeight,
    points: [
      [0, y],
      [sourceWidth, y],
      [sourceWidth, y + cropHeight],
      [0, y + cropHeight],
    ],
  };
}

function isPdfCoverWhitePixel(
  pixels: Uint8Array | Uint8ClampedArray,
  index: number,
  components: number,
) {
  return (
    pixels[index] >= PDF_COVER_WHITE_PIXEL_THRESHOLD &&
    pixels[index + 1] >= PDF_COVER_WHITE_PIXEL_THRESHOLD &&
    pixels[index + 2] >= PDF_COVER_WHITE_PIXEL_THRESHOLD &&
    (components < 4 || pixels[index + 3] >= PDF_COVER_WHITE_PIXEL_THRESHOLD)
  );
}

export function detectPdfCoverContentTopOffset(params: {
  width: number;
  height: number;
  components?: number;
  stride?: number;
  pixels?: Uint8Array | Uint8ClampedArray;
}) {
  const width = Math.max(1, Math.floor(params.width));
  const height = Math.max(1, Math.floor(params.height));
  const components = Math.max(1, Math.floor(params.components ?? 3));
  if (components < 3 || params.pixels == null) {
    return 0;
  }
  const providedStride = Math.floor(params.stride ?? 0);
  const stride =
    Number.isFinite(providedStride) && providedStride > 0
      ? Math.max(width * components, providedStride)
      : width * components;
  const pixels = params.pixels;
  const columnStep = Math.max(1, Math.floor(width / 600));
  const sampledColumns = Math.ceil(width / columnStep);
  const minNonWhitePixels = Math.max(
    PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_PIXELS,
    Math.ceil(sampledColumns * PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_RATIO),
  );
  const minWhitespaceHeight = Math.max(
    PDF_COVER_TOP_WHITESPACE_PADDING_PX * 2,
    Math.floor(height * PDF_COVER_TOP_WHITESPACE_MIN_RATIO),
  );

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    let nonWhitePixels = 0;

    for (let x = 0; x < width; x += columnStep) {
      const index = rowStart + x * components;
      if (!isPdfCoverWhitePixel(pixels, index, components)) {
        nonWhitePixels += 1;
        if (nonWhitePixels >= minNonWhitePixels) {
          if (y < minWhitespaceHeight) {
            return 0;
          }

          return Math.max(0, y - PDF_COVER_TOP_WHITESPACE_PADDING_PX);
        }
      }
    }
  }

  return 0;
}
