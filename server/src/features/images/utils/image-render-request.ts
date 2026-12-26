import { ImageRenderError } from "../types";

const IMAGE_SIZE_LIMITS = { min: 1, max: 2000 } as const;
const IMAGE_QUALITY_LIMITS = { min: 1, max: 100 } as const;

type SupportedResizeMode = "cover" | "contain" | "fill";
export type SupportedOutputFormat =
  "jpeg" | "png" | "webp" | "avif" | "gif" | "tiff";
export type RequestedImageFormat = "origin" | SupportedOutputFormat;

export type NormalizedImageTransform = {
  width?: number;
  height?: number;
  resize: SupportedResizeMode;
  quality?: number;
  format?: RequestedImageFormat;
};

export type ImageRenderRequest = {
  sourceUrl: string;
  sourceETag?: string;
  sourceLastModified?: string;
  accept?: string;
  ifNoneMatch?: string;
  transform: NormalizedImageTransform;
};

const ALLOWED_REQUEST_KEYS = new Set([
  "sourceUrl",
  "sourceETag",
  "sourceLastModified",
  "accept",
  "ifNoneMatch",
  "transform",
]);

const ALLOWED_TRANSFORM_KEYS = new Set([
  "width",
  "height",
  "resize",
  "quality",
  "format",
]);

const SUPPORTED_RESIZE_MODES = new Set<string>(["cover", "contain", "fill"]);

export const OUTPUT_FORMAT_ALIASES: Record<string, SupportedOutputFormat> = {
  jpeg: "jpeg",
  jpg: "jpeg",
  png: "png",
  webp: "webp",
  avif: "avif",
  gif: "gif",
  tiff: "tiff",
  tif: "tiff",
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseDimension(
  value: unknown,
  field: "width" | "height",
): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ImageRenderError(
      400,
      "InvalidDimensions",
      `Invalid image ${field}: expected a positive integer`,
    );
  }
  return Math.min(
    Math.max(value, IMAGE_SIZE_LIMITS.min),
    IMAGE_SIZE_LIMITS.max,
  );
}

function parseQuality(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < IMAGE_QUALITY_LIMITS.min ||
    value > IMAGE_QUALITY_LIMITS.max
  ) {
    throw new ImageRenderError(
      400,
      "InvalidQuality",
      `Invalid image quality: expected an integer between ${IMAGE_QUALITY_LIMITS.min} and ${IMAGE_QUALITY_LIMITS.max}`,
    );
  }
  return value;
}

function parseResizeMode(value: unknown): SupportedResizeMode {
  if (value === undefined || value === null || value === "") {
    return "cover";
  }
  if (typeof value !== "string" || !SUPPORTED_RESIZE_MODES.has(value)) {
    throw new ImageRenderError(
      400,
      "UnsupportedResizeMode",
      `Unsupported resize mode: ${String(value)}`,
    );
  }
  return value as SupportedResizeMode;
}

function parseFormat(value: unknown): RequestedImageFormat | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new ImageRenderError(
      400,
      "UnsupportedImageFormat",
      `Unsupported image format: ${String(value)}`,
    );
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "origin") {
    return "origin";
  }
  const mapped = OUTPUT_FORMAT_ALIASES[normalized];
  if (!mapped) {
    throw new ImageRenderError(
      400,
      "UnsupportedImageFormat",
      `Unsupported image format: ${value}`,
    );
  }
  return mapped;
}

export function parseImageRenderRequest(payload: unknown): ImageRenderRequest {
  if (!isPlainRecord(payload)) {
    throw new ImageRenderError(
      400,
      "InvalidRequest",
      "Image render payload must be a JSON object",
    );
  }

  const unknownRequestKeys = Object.keys(payload).filter(
    (key) => !ALLOWED_REQUEST_KEYS.has(key),
  );
  if (unknownRequestKeys.length > 0) {
    throw new ImageRenderError(
      400,
      "UnsupportedOption",
      `Unsupported image render parameter(s): ${unknownRequestKeys.join(", ")}`,
    );
  }

  const sourceUrlRaw = payload.sourceUrl;
  if (typeof sourceUrlRaw !== "string" || !sourceUrlRaw.trim()) {
    throw new ImageRenderError(
      400,
      "InvalidSourceUrl",
      "sourceUrl is required",
    );
  }
  let parsedSourceUrl: URL;
  try {
    parsedSourceUrl = new URL(sourceUrlRaw);
  } catch {
    throw new ImageRenderError(
      400,
      "InvalidSourceUrl",
      "sourceUrl must be a valid URL",
    );
  }
  if (
    parsedSourceUrl.protocol !== "http:" &&
    parsedSourceUrl.protocol !== "https:"
  ) {
    throw new ImageRenderError(
      400,
      "InvalidSourceUrl",
      "sourceUrl must use http or https",
    );
  }

  const rawTransform = payload.transform ?? {};
  if (!isPlainRecord(rawTransform)) {
    throw new ImageRenderError(
      400,
      "InvalidTransform",
      "transform must be an object",
    );
  }
  const unknownTransformKeys = Object.keys(rawTransform).filter(
    (key) => !ALLOWED_TRANSFORM_KEYS.has(key),
  );
  if (unknownTransformKeys.length > 0) {
    throw new ImageRenderError(
      400,
      "UnsupportedTransformOption",
      `Unsupported image transform option(s): ${unknownTransformKeys.join(", ")}`,
    );
  }

  const optionalString = (value: unknown, name: string): string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string") {
      throw new ImageRenderError(
        400,
        "InvalidRequest",
        `${name} must be a string`,
      );
    }
    const trimmed = value.trim();
    return trimmed || undefined;
  };

  return {
    sourceUrl: parsedSourceUrl.toString(),
    sourceETag: optionalString(payload.sourceETag, "sourceETag"),
    sourceLastModified: optionalString(
      payload.sourceLastModified,
      "sourceLastModified",
    ),
    accept: optionalString(payload.accept, "accept"),
    ifNoneMatch: optionalString(payload.ifNoneMatch, "ifNoneMatch"),
    transform: {
      width: parseDimension(rawTransform.width, "width"),
      height: parseDimension(rawTransform.height, "height"),
      resize: parseResizeMode(rawTransform.resize),
      quality: parseQuality(rawTransform.quality),
      format: parseFormat(rawTransform.format),
    },
  };
}
