import { Logic } from "@app/common/features/core/logic/logic";
import { Effect } from "effect";
import { createHash } from "node:crypto";
import sharp, { type Metadata, type ResizeOptions, type Sharp } from "sharp";
import type {
  ImageRenderSourceFetchResult,
  ImageRenderSourceServiceInterface,
} from "../services/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { ImageRenderError } from "../types";
import {
  OUTPUT_FORMAT_ALIASES,
  parseImageRenderRequest,
  type ImageRenderRequest,
  type NormalizedImageTransform,
  type RequestedImageFormat,
  type SupportedOutputFormat,
} from "../utils/image-render-request";

const DEFAULT_IMAGE_QUALITY = 80;
const MAX_SRC_RESOLUTION_MEGAPIXELS = 16.8;
const MAX_SRC_RESOLUTION_PIXELS = Math.floor(
  MAX_SRC_RESOLUTION_MEGAPIXELS * 1_000_000,
);
const MAX_ANIMATED_TOTAL_MEGAPIXELS = 100;
const MAX_ANIMATED_TOTAL_PIXELS = MAX_ANIMATED_TOTAL_MEGAPIXELS * 1_000_000;
const DEFAULT_MAX_SOURCE_BYTES = 50 * 1024 * 1024;
const DEFAULT_SOURCE_FETCH_TIMEOUT_MS = 30_000;

export type ImageRenderResult =
  | {
      kind: "not-modified";
      etag: string;
      vary?: string;
      lastModified?: string;
    }
  | {
      kind: "rendered";
      bytes: Buffer;
      contentType: string;
      etag: string;
      vary?: string;
      lastModified?: string;
    };

const ANIMATED_INPUT_FORMATS = new Set<string>(["gif", "webp"]);

const ANIMATED_OUTPUT_FORMATS = new Set<SupportedOutputFormat>(["gif", "webp"]);

const FORMAT_TO_CONTENT_TYPE: Record<SupportedOutputFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
  tiff: "image/tiff",
};

function acceptsWebp(acceptHeader: string | undefined): boolean {
  if (!acceptHeader) return false;
  for (const part of acceptHeader.split(",")) {
    const [rawMediaType, ...params] = part.split(";");
    if (rawMediaType?.trim().toLowerCase() !== "image/webp") {
      continue;
    }
    let quality = 1;
    for (const param of params) {
      const [key, value] = param.split("=");
      if (key?.trim().toLowerCase() === "q" && value !== undefined) {
        const parsed = Number.parseFloat(value.trim());
        if (Number.isFinite(parsed)) {
          quality = parsed;
        }
      }
    }
    if (quality > 0) {
      return true;
    }
  }
  return false;
}

function normalizeETagForComparison(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("W/") || trimmed.startsWith("w/")
    ? trimmed.slice(2).trim()
    : trimmed;
}

function ifNoneMatchMatches(
  ifNoneMatch: string | undefined,
  etag: string,
): boolean {
  if (!ifNoneMatch) return false;
  const target = normalizeETagForComparison(etag);
  for (const candidate of ifNoneMatch.split(",")) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    if (trimmed === "*") return true;
    if (normalizeETagForComparison(trimmed) === target) return true;
  }
  return false;
}

function computeRenditionETag(params: {
  sourceETag: string;
  transform: NormalizedImageTransform;
  autoWebp: boolean;
}): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        v: 1,
        sourceETag: params.sourceETag,
        width: params.transform.width ?? null,
        height: params.transform.height ?? null,
        resize: params.transform.resize,
        quality: params.transform.quality ?? null,
        format: params.transform.format ?? null,
        autoWebp: params.autoWebp,
      }),
    )
    .digest("hex")
    .slice(0, 32);
  return `"${digest}"`;
}

function resolveFrameDimensions(metadata: Metadata): {
  width: number;
  height: number;
} {
  const rawWidth = metadata.width;
  const rawHeight = metadata.pageHeight ?? metadata.height;
  if (!rawWidth || !rawHeight || rawWidth < 1 || rawHeight < 1) {
    throw new ImageRenderError(
      422,
      "InvalidImage",
      "Unable to determine source image dimensions",
    );
  }
  return { width: rawWidth, height: rawHeight };
}

function resolveOrientedDimensions(metadata: Metadata): {
  width: number;
  height: number;
} {
  const { width: rawWidth, height: rawHeight } =
    resolveFrameDimensions(metadata);
  const isRotated90 =
    metadata.orientation !== undefined &&
    metadata.orientation >= 5 &&
    metadata.orientation <= 8;
  return isRotated90
    ? { width: rawHeight, height: rawWidth }
    : { width: rawWidth, height: rawHeight };
}

/**
 * Matches imgproxy's resizing_type semantics with enlarge=false:
 * - contain (imgproxy fit): fit inside target bounds without enlargement
 * - cover (imgproxy fill): cover & center-crop to min(target, source) bounds without enlargement
 * - fill (imgproxy force): exact resize ignoring aspect ratio, scaled down by min(1, srcW/w, srcH/h) without enlargement
 */
function buildSharpResizeOptions(params: {
  transform: NormalizedImageTransform;
  sourceWidth: number;
  sourceHeight: number;
}): ResizeOptions | null {
  const { width, height, resize } = params.transform;
  if (width === undefined && height === undefined) {
    return null;
  }

  if (resize === "contain") {
    return {
      width,
      height,
      fit: "inside",
      withoutEnlargement: true,
    };
  }

  // Single-axis cover/fill in imgproxy calculates the missing dimension
  // preserving aspect ratio without enlargement.
  if (width === undefined || height === undefined) {
    return {
      width,
      height,
      fit: "inside",
      withoutEnlargement: true,
    };
  }

  if (resize === "cover") {
    return {
      width: Math.min(width, params.sourceWidth),
      height: Math.min(height, params.sourceHeight),
      fit: "cover",
      position: "centre",
    };
  }

  // resize === 'fill' (imgproxy resizing_type:force with enlarge=false)
  const scale = Math.min(
    1,
    params.sourceWidth / width,
    params.sourceHeight / height,
  );
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    fit: "fill",
  };
}

function resolveOutputFormat(params: {
  requestedFormat: RequestedImageFormat | undefined;
  autoWebp: boolean;
  sourceFormat: string | undefined;
  hasAlpha: boolean;
}): SupportedOutputFormat {
  if (params.requestedFormat && params.requestedFormat !== "origin") {
    return params.requestedFormat;
  }
  if (params.autoWebp) {
    return "webp";
  }
  if (params.sourceFormat) {
    const mapped = OUTPUT_FORMAT_ALIASES[params.sourceFormat.toLowerCase()];
    if (mapped) {
      return mapped;
    }
  }
  return params.hasAlpha ? "png" : "jpeg";
}

function applyOutputFormat(
  pipeline: Sharp,
  format: SupportedOutputFormat,
  quality: number | undefined,
): Sharp {
  const effectiveQuality = quality ?? DEFAULT_IMAGE_QUALITY;
  switch (format) {
    case "jpeg":
      return pipeline.jpeg({ quality: effectiveQuality });
    case "webp":
      return pipeline.webp({ quality: effectiveQuality });
    case "avif":
      return pipeline.avif({ quality: effectiveQuality });
    case "tiff":
      return pipeline.tiff({ quality: effectiveQuality });
    case "png":
      return pipeline.png();
    case "gif":
      return pipeline.gif();
  }
}

function classifySharpError(error: unknown): ImageRenderError {
  if (error instanceof ImageRenderError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/exceeds pixel limit/i.test(message)) {
    return new ImageRenderError(
      422,
      "SourceResolutionExceeded",
      `Source image resolution exceeds ${MAX_SRC_RESOLUTION_MEGAPIXELS} MP limit`,
    );
  }
  return new ImageRenderError(
    422,
    "ImageProcessingError",
    message || "Image transformation failed",
  );
}

interface ImageRenderLogicProps {
  source: ImageRenderSourceServiceInterface;
  maxSourceBytes?: number;
  sourceFetchTimeoutMs?: number;
  maxSrcResolutionPixels?: number;
  maxAnimatedTotalPixels?: number;
}

export class ImageRenderLogic extends Logic<
  ImageRenderLogicProps,
  Record<string, never>
> {
  private readonly maxSourceBytes: number;
  private readonly sourceFetchTimeoutMs: number;
  private readonly maxSrcResolutionPixels: number;
  private readonly maxAnimatedTotalPixels: number;

  constructor(deps: ImageRenderLogicProps) {
    super({ deps, initialState: {} });
    this.maxSourceBytes = deps.maxSourceBytes ?? DEFAULT_MAX_SOURCE_BYTES;
    this.sourceFetchTimeoutMs =
      deps.sourceFetchTimeoutMs ?? DEFAULT_SOURCE_FETCH_TIMEOUT_MS;
    this.maxSrcResolutionPixels =
      deps.maxSrcResolutionPixels ?? MAX_SRC_RESOLUTION_PIXELS;
    this.maxAnimatedTotalPixels =
      deps.maxAnimatedTotalPixels ?? MAX_ANIMATED_TOTAL_PIXELS;
  }

  /** The image worker takes a Promise. */
  async render(
    payload: unknown,
    options: { signal?: AbortSignal } = {},
  ): Promise<ImageRenderResult> {
    try {
      return await runBoundaryEffect(this.renderEffect(payload), options);
    } catch (error) {
      if (!(error instanceof RequestCancelledError)) throw error;
      throw new ImageRenderError(
        499,
        "RequestAborted",
        "Image render request was aborted",
      );
    }
  }

  private renderEffect(
    payload: unknown,
  ): Effect.Effect<ImageRenderResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const request = yield* attemptSync(() =>
        parseImageRenderRequest(payload),
      );
      const canNegotiateWebp = request.transform.format === undefined;
      const autoWebp = canNegotiateWebp && acceptsWebp(request.accept);
      const vary = canNegotiateWebp ? "Accept" : undefined;

      if (request.sourceETag) {
        const precomputedETag = computeRenditionETag({
          sourceETag: request.sourceETag,
          transform: request.transform,
          autoWebp,
        });
        if (ifNoneMatchMatches(request.ifNoneMatch, precomputedETag)) {
          return {
            kind: "not-modified",
            etag: precomputedETag,
            vary,
            lastModified: request.sourceLastModified,
          };
        }
      }

      const source = yield* this.deps.source
        .fetchSourceImage({
          sourceUrl: request.sourceUrl,
          maxBytes: this.maxSourceBytes,
          timeoutMs: this.sourceFetchTimeoutMs,
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new ImageRenderError(error.httpStatus, error.code, error.message),
          ),
        );

      const effectiveSourceETag =
        request.sourceETag ?? source.etag ?? undefined;
      const effectiveLastModified =
        request.sourceLastModified ?? source.lastModified ?? undefined;

      if (!request.sourceETag && effectiveSourceETag) {
        const derivedETag = computeRenditionETag({
          sourceETag: effectiveSourceETag,
          transform: request.transform,
          autoWebp,
        });
        if (ifNoneMatchMatches(request.ifNoneMatch, derivedETag)) {
          return {
            kind: "not-modified",
            etag: derivedETag,
            vary,
            lastModified: effectiveLastModified,
          };
        }
      }

      const { bytes, contentType } = yield* this.transformSource(
        source,
        request,
        autoWebp,
      ).pipe(Effect.mapError(classifySharpError));
      const etag = effectiveSourceETag
        ? computeRenditionETag({
            sourceETag: effectiveSourceETag,
            transform: request.transform,
            autoWebp,
          })
        : `"${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}"`;

      if (ifNoneMatchMatches(request.ifNoneMatch, etag)) {
        return {
          kind: "not-modified",
          etag,
          vary,
          lastModified: effectiveLastModified,
        };
      }

      return {
        kind: "rendered",
        bytes,
        contentType,
        etag,
        vary,
        lastModified: effectiveLastModified,
      };
    });
  }

  private transformSource(
    source: ImageRenderSourceFetchResult,
    request: ImageRenderRequest,
    autoWebp: boolean,
  ): Effect.Effect<{ bytes: Buffer; contentType: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const probeImage = yield* attemptSync(() =>
        sharp(source.bytes, { limitInputPixels: this.maxSrcResolutionPixels }),
      );
      const metadata = yield* attempt(() => probeImage.metadata());
      const { outputFormat, pipeline } = yield* attemptSync(() =>
        this.planTransform({ source, request, autoWebp, probeImage, metadata }),
      );
      return {
        bytes: yield* attempt(() => pipeline.toBuffer()),
        contentType: FORMAT_TO_CONTENT_TYPE[outputFormat],
      };
    });
  }

  private planTransform({
    autoWebp,
    metadata,
    probeImage,
    request,
    source,
  }: {
    source: ImageRenderSourceFetchResult;
    request: ImageRenderRequest;
    autoWebp: boolean;
    probeImage: Sharp;
    metadata: Metadata;
  }): { outputFormat: SupportedOutputFormat; pipeline: Sharp } {
    const frameDimensions = resolveFrameDimensions(metadata);

    if (
      frameDimensions.width * frameDimensions.height >
      this.maxSrcResolutionPixels
    ) {
      throw new ImageRenderError(
        422,
        "SourceResolutionExceeded",
        `Source image resolution exceeds ${MAX_SRC_RESOLUTION_MEGAPIXELS} MP limit`,
      );
    }

    const outputFormat = resolveOutputFormat({
      requestedFormat: request.transform.format,
      autoWebp,
      sourceFormat: metadata.format,
      hasAlpha: Boolean(metadata.hasAlpha),
    });

    const sourceFormat = metadata.format?.toLowerCase();
    const pageCount = metadata.pages ?? 1;
    const isAnimatedInput =
      pageCount > 1 &&
      sourceFormat !== undefined &&
      ANIMATED_INPUT_FORMATS.has(sourceFormat);
    const preserveAnimation =
      isAnimatedInput && ANIMATED_OUTPUT_FORMATS.has(outputFormat);

    if (preserveAnimation) {
      const totalAnimatedPixels =
        frameDimensions.width * frameDimensions.height * pageCount;
      if (totalAnimatedPixels > this.maxAnimatedTotalPixels) {
        throw new ImageRenderError(
          422,
          "SourceResolutionExceeded",
          `Animated image total resolution exceeds ${MAX_ANIMATED_TOTAL_MEGAPIXELS} MP limit across frames`,
        );
      }
    }

    // When the output preserves animation, use raw frame dimensions
    // and skip EXIF auto-orientation. Single-frame output uses .rotate().
    const { width: sourceWidth, height: sourceHeight } = preserveAnimation
      ? frameDimensions
      : resolveOrientedDimensions(metadata);

    const image = preserveAnimation
      ? sharp(source.bytes, {
          animated: true,
          limitInputPixels: this.maxAnimatedTotalPixels,
        })
      : probeImage;

    let pipeline = preserveAnimation ? image : image.rotate();
    const resizeOptions = buildSharpResizeOptions({
      transform: request.transform,
      sourceWidth,
      sourceHeight,
    });
    if (resizeOptions) {
      pipeline = pipeline.resize(resizeOptions);
    }

    pipeline = applyOutputFormat(
      pipeline,
      outputFormat,
      request.transform.quality,
    );

    return { outputFormat, pipeline };
  }
}
