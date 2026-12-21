import { createHash } from 'node:crypto'
import sharp, { type Metadata, type ResizeOptions, type Sharp } from 'sharp'
import {
    ImageRenderSourceFetchError,
    type ImageRenderSourceServiceInterface,
} from '../services/types'

export const IMAGE_SIZE_LIMITS = { min: 1, max: 2000 } as const
export const IMAGE_QUALITY_LIMITS = { min: 1, max: 100 } as const
export const DEFAULT_IMAGE_QUALITY = 80
export const MAX_SRC_RESOLUTION_MEGAPIXELS = 16.8
export const MAX_SRC_RESOLUTION_PIXELS = Math.floor(
    MAX_SRC_RESOLUTION_MEGAPIXELS * 1_000_000,
)
export const MAX_ANIMATED_TOTAL_MEGAPIXELS = 100
export const MAX_ANIMATED_TOTAL_PIXELS =
    MAX_ANIMATED_TOTAL_MEGAPIXELS * 1_000_000
export const DEFAULT_MAX_SOURCE_BYTES = 50 * 1024 * 1024
export const DEFAULT_SOURCE_FETCH_TIMEOUT_MS = 30_000

export type SupportedResizeMode = 'cover' | 'contain' | 'fill'
export type SupportedOutputFormat =
    | 'jpeg'
    | 'png'
    | 'webp'
    | 'avif'
    | 'gif'
    | 'tiff'
export type RequestedImageFormat = 'origin' | SupportedOutputFormat

export type NormalizedImageTransform = {
    width?: number
    height?: number
    resize: SupportedResizeMode
    quality?: number
    format?: RequestedImageFormat
}

export type ImageRenderRequest = {
    sourceUrl: string
    sourceETag?: string
    sourceLastModified?: string
    accept?: string
    ifNoneMatch?: string
    transform: NormalizedImageTransform
}

export type ImageRenderResult =
    | {
          kind: 'not-modified'
          etag: string
          vary?: string
          lastModified?: string
      }
    | {
          kind: 'rendered'
          bytes: Buffer
          contentType: string
          etag: string
          vary?: string
          lastModified?: string
      }

export class ImageRenderError extends Error {
    constructor(
        public readonly httpStatus: number,
        public readonly code: string,
        message: string,
    ) {
        super(message)
        this.name = 'ImageRenderError'
    }
}

const ALLOWED_REQUEST_KEYS = new Set([
    'sourceUrl',
    'sourceETag',
    'sourceLastModified',
    'accept',
    'ifNoneMatch',
    'transform',
])

const ALLOWED_TRANSFORM_KEYS = new Set([
    'width',
    'height',
    'resize',
    'quality',
    'format',
])

const SUPPORTED_RESIZE_MODES = new Set<string>(['cover', 'contain', 'fill'])

const ANIMATED_INPUT_FORMATS = new Set<string>(['gif', 'webp'])

const ANIMATED_OUTPUT_FORMATS = new Set<SupportedOutputFormat>(['gif', 'webp'])

const OUTPUT_FORMAT_ALIASES: Record<string, SupportedOutputFormat> = {
    jpeg: 'jpeg',
    jpg: 'jpeg',
    png: 'png',
    webp: 'webp',
    avif: 'avif',
    gif: 'gif',
    tiff: 'tiff',
    tif: 'tiff',
}

const FORMAT_TO_CONTENT_TYPE: Record<SupportedOutputFormat, string> = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    avif: 'image/avif',
    gif: 'image/gif',
    tiff: 'image/tiff',
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseDimension(
    value: unknown,
    field: 'width' | 'height',
): number | undefined {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new ImageRenderError(
            400,
            'InvalidDimensions',
            `Invalid image ${field}: expected a positive integer`,
        )
    }
    return Math.min(
        Math.max(value, IMAGE_SIZE_LIMITS.min),
        IMAGE_SIZE_LIMITS.max,
    )
}

function parseQuality(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < IMAGE_QUALITY_LIMITS.min ||
        value > IMAGE_QUALITY_LIMITS.max
    ) {
        throw new ImageRenderError(
            400,
            'InvalidQuality',
            `Invalid image quality: expected an integer between ${IMAGE_QUALITY_LIMITS.min} and ${IMAGE_QUALITY_LIMITS.max}`,
        )
    }
    return value
}

function parseResizeMode(value: unknown): SupportedResizeMode {
    if (value === undefined || value === null || value === '') {
        return 'cover'
    }
    if (typeof value !== 'string' || !SUPPORTED_RESIZE_MODES.has(value)) {
        throw new ImageRenderError(
            400,
            'UnsupportedResizeMode',
            `Unsupported resize mode: ${String(value)}`,
        )
    }
    return value as SupportedResizeMode
}

function parseFormat(value: unknown): RequestedImageFormat | undefined {
    if (value === undefined || value === null || value === '') {
        return undefined
    }
    if (typeof value !== 'string') {
        throw new ImageRenderError(
            400,
            'UnsupportedImageFormat',
            `Unsupported image format: ${String(value)}`,
        )
    }
    const normalized = value.trim().toLowerCase()
    if (normalized === 'origin') {
        return 'origin'
    }
    const mapped = OUTPUT_FORMAT_ALIASES[normalized]
    if (!mapped) {
        throw new ImageRenderError(
            400,
            'UnsupportedImageFormat',
            `Unsupported image format: ${value}`,
        )
    }
    return mapped
}

export function parseImageRenderRequest(payload: unknown): ImageRenderRequest {
    if (!isPlainRecord(payload)) {
        throw new ImageRenderError(
            400,
            'InvalidRequest',
            'Image render payload must be a JSON object',
        )
    }

    const unknownRequestKeys = Object.keys(payload).filter(
        (key) => !ALLOWED_REQUEST_KEYS.has(key),
    )
    if (unknownRequestKeys.length > 0) {
        throw new ImageRenderError(
            400,
            'UnsupportedOption',
            `Unsupported image render parameter(s): ${unknownRequestKeys.join(', ')}`,
        )
    }

    const sourceUrlRaw = payload.sourceUrl
    if (typeof sourceUrlRaw !== 'string' || !sourceUrlRaw.trim()) {
        throw new ImageRenderError(
            400,
            'InvalidSourceUrl',
            'sourceUrl is required',
        )
    }
    let parsedSourceUrl: URL
    try {
        parsedSourceUrl = new URL(sourceUrlRaw)
    } catch {
        throw new ImageRenderError(
            400,
            'InvalidSourceUrl',
            'sourceUrl must be a valid URL',
        )
    }
    if (
        parsedSourceUrl.protocol !== 'http:' &&
        parsedSourceUrl.protocol !== 'https:'
    ) {
        throw new ImageRenderError(
            400,
            'InvalidSourceUrl',
            'sourceUrl must use http or https',
        )
    }

    const rawTransform = payload.transform ?? {}
    if (!isPlainRecord(rawTransform)) {
        throw new ImageRenderError(
            400,
            'InvalidTransform',
            'transform must be an object',
        )
    }
    const unknownTransformKeys = Object.keys(rawTransform).filter(
        (key) => !ALLOWED_TRANSFORM_KEYS.has(key),
    )
    if (unknownTransformKeys.length > 0) {
        throw new ImageRenderError(
            400,
            'UnsupportedTransformOption',
            `Unsupported image transform option(s): ${unknownTransformKeys.join(', ')}`,
        )
    }

    const optionalString = (
        value: unknown,
        name: string,
    ): string | undefined => {
        if (value === undefined || value === null) return undefined
        if (typeof value !== 'string') {
            throw new ImageRenderError(
                400,
                'InvalidRequest',
                `${name} must be a string`,
            )
        }
        const trimmed = value.trim()
        return trimmed || undefined
    }

    return {
        sourceUrl: parsedSourceUrl.toString(),
        sourceETag: optionalString(payload.sourceETag, 'sourceETag'),
        sourceLastModified: optionalString(
            payload.sourceLastModified,
            'sourceLastModified',
        ),
        accept: optionalString(payload.accept, 'accept'),
        ifNoneMatch: optionalString(payload.ifNoneMatch, 'ifNoneMatch'),
        transform: {
            width: parseDimension(rawTransform.width, 'width'),
            height: parseDimension(rawTransform.height, 'height'),
            resize: parseResizeMode(rawTransform.resize),
            quality: parseQuality(rawTransform.quality),
            format: parseFormat(rawTransform.format),
        },
    }
}

export function acceptsWebp(acceptHeader: string | undefined): boolean {
    if (!acceptHeader) return false
    for (const part of acceptHeader.split(',')) {
        const [rawMediaType, ...params] = part.split(';')
        if (rawMediaType?.trim().toLowerCase() !== 'image/webp') {
            continue
        }
        let quality = 1
        for (const param of params) {
            const [key, value] = param.split('=')
            if (key?.trim().toLowerCase() === 'q' && value !== undefined) {
                const parsed = Number.parseFloat(value.trim())
                if (Number.isFinite(parsed)) {
                    quality = parsed
                }
            }
        }
        if (quality > 0) {
            return true
        }
    }
    return false
}

function normalizeETagForComparison(tag: string): string {
    const trimmed = tag.trim()
    return trimmed.startsWith('W/') || trimmed.startsWith('w/')
        ? trimmed.slice(2).trim()
        : trimmed
}

export function ifNoneMatchMatches(
    ifNoneMatch: string | undefined,
    etag: string,
): boolean {
    if (!ifNoneMatch) return false
    const target = normalizeETagForComparison(etag)
    for (const candidate of ifNoneMatch.split(',')) {
        const trimmed = candidate.trim()
        if (!trimmed) continue
        if (trimmed === '*') return true
        if (normalizeETagForComparison(trimmed) === target) return true
    }
    return false
}

export function computeRenditionETag(params: {
    sourceETag: string
    transform: NormalizedImageTransform
    autoWebp: boolean
}): string {
    const digest = createHash('sha256')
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
        .digest('hex')
        .slice(0, 32)
    return `"${digest}"`
}

function resolveFrameDimensions(metadata: Metadata): {
    width: number
    height: number
} {
    const rawWidth = metadata.width
    const rawHeight = metadata.pageHeight ?? metadata.height
    if (!rawWidth || !rawHeight || rawWidth < 1 || rawHeight < 1) {
        throw new ImageRenderError(
            422,
            'InvalidImage',
            'Unable to determine source image dimensions',
        )
    }
    return { width: rawWidth, height: rawHeight }
}

function resolveOrientedDimensions(metadata: Metadata): {
    width: number
    height: number
} {
    const { width: rawWidth, height: rawHeight } =
        resolveFrameDimensions(metadata)
    const isRotated90 =
        metadata.orientation !== undefined &&
        metadata.orientation >= 5 &&
        metadata.orientation <= 8
    return isRotated90
        ? { width: rawHeight, height: rawWidth }
        : { width: rawWidth, height: rawHeight }
}

/**
 * Matches imgproxy's resizing_type semantics with enlarge=false:
 * - contain (imgproxy fit): fit inside target bounds without enlargement
 * - cover (imgproxy fill): cover & center-crop to min(target, source) bounds without enlargement
 * - fill (imgproxy force): exact resize ignoring aspect ratio, scaled down by min(1, srcW/w, srcH/h) without enlargement
 */
export function buildSharpResizeOptions(params: {
    transform: NormalizedImageTransform
    sourceWidth: number
    sourceHeight: number
}): ResizeOptions | null {
    const { width, height, resize } = params.transform
    if (width === undefined && height === undefined) {
        return null
    }

    if (resize === 'contain') {
        return {
            width,
            height,
            fit: 'inside',
            withoutEnlargement: true,
        }
    }

    // Single-axis cover/fill in imgproxy calculates the missing dimension
    // preserving aspect ratio without enlargement.
    if (width === undefined || height === undefined) {
        return {
            width,
            height,
            fit: 'inside',
            withoutEnlargement: true,
        }
    }

    if (resize === 'cover') {
        return {
            width: Math.min(width, params.sourceWidth),
            height: Math.min(height, params.sourceHeight),
            fit: 'cover',
            position: 'centre',
        }
    }

    // resize === 'fill' (imgproxy resizing_type:force with enlarge=false)
    const scale = Math.min(
        1,
        params.sourceWidth / width,
        params.sourceHeight / height,
    )
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        fit: 'fill',
    }
}

function resolveOutputFormat(params: {
    requestedFormat: RequestedImageFormat | undefined
    autoWebp: boolean
    sourceFormat: string | undefined
    hasAlpha: boolean
}): SupportedOutputFormat {
    if (params.requestedFormat && params.requestedFormat !== 'origin') {
        return params.requestedFormat
    }
    if (params.autoWebp) {
        return 'webp'
    }
    if (params.sourceFormat) {
        const mapped = OUTPUT_FORMAT_ALIASES[params.sourceFormat.toLowerCase()]
        if (mapped) {
            return mapped
        }
    }
    return params.hasAlpha ? 'png' : 'jpeg'
}

function applyOutputFormat(
    pipeline: Sharp,
    format: SupportedOutputFormat,
    quality: number | undefined,
): Sharp {
    const effectiveQuality = quality ?? DEFAULT_IMAGE_QUALITY
    switch (format) {
        case 'jpeg':
            return pipeline.jpeg({ quality: effectiveQuality })
        case 'webp':
            return pipeline.webp({ quality: effectiveQuality })
        case 'avif':
            return pipeline.avif({ quality: effectiveQuality })
        case 'tiff':
            return pipeline.tiff({ quality: effectiveQuality })
        case 'png':
            return pipeline.png()
        case 'gif':
            return pipeline.gif()
    }
}

function classifySharpError(error: unknown): ImageRenderError {
    if (error instanceof ImageRenderError) {
        return error
    }
    const message = error instanceof Error ? error.message : String(error)
    if (/exceeds pixel limit/i.test(message)) {
        return new ImageRenderError(
            422,
            'SourceResolutionExceeded',
            `Source image resolution exceeds ${MAX_SRC_RESOLUTION_MEGAPIXELS} MP limit`,
        )
    }
    return new ImageRenderError(
        422,
        'ImageProcessingError',
        message || 'Image transformation failed',
    )
}

export class ImageRenderLogic {
    private readonly maxSourceBytes: number
    private readonly sourceFetchTimeoutMs: number
    private readonly maxSrcResolutionPixels: number
    private readonly maxAnimatedTotalPixels: number

    constructor(
        private readonly deps: {
            sourceService: ImageRenderSourceServiceInterface
            maxSourceBytes?: number
            sourceFetchTimeoutMs?: number
            maxSrcResolutionPixels?: number
            maxAnimatedTotalPixels?: number
        },
    ) {
        this.maxSourceBytes = deps.maxSourceBytes ?? DEFAULT_MAX_SOURCE_BYTES
        this.sourceFetchTimeoutMs =
            deps.sourceFetchTimeoutMs ?? DEFAULT_SOURCE_FETCH_TIMEOUT_MS
        this.maxSrcResolutionPixels =
            deps.maxSrcResolutionPixels ?? MAX_SRC_RESOLUTION_PIXELS
        this.maxAnimatedTotalPixels =
            deps.maxAnimatedTotalPixels ?? MAX_ANIMATED_TOTAL_PIXELS
    }

    async render(
        payload: unknown,
        options: { signal?: AbortSignal } = {},
    ): Promise<ImageRenderResult> {
        const request = parseImageRenderRequest(payload)
        const canNegotiateWebp = request.transform.format === undefined
        const autoWebp = canNegotiateWebp && acceptsWebp(request.accept)
        const vary = canNegotiateWebp ? 'Accept' : undefined

        if (request.sourceETag) {
            const precomputedETag = computeRenditionETag({
                sourceETag: request.sourceETag,
                transform: request.transform,
                autoWebp,
            })
            if (ifNoneMatchMatches(request.ifNoneMatch, precomputedETag)) {
                return {
                    kind: 'not-modified',
                    etag: precomputedETag,
                    vary,
                    lastModified: request.sourceLastModified,
                }
            }
        }

        let source
        try {
            source = await this.deps.sourceService.fetchSourceImage({
                sourceUrl: request.sourceUrl,
                maxBytes: this.maxSourceBytes,
                timeoutMs: this.sourceFetchTimeoutMs,
                signal: options.signal,
            })
        } catch (error) {
            if (error instanceof ImageRenderSourceFetchError) {
                throw new ImageRenderError(
                    error.httpStatus,
                    error.code,
                    error.message,
                )
            }
            throw error
        }

        const effectiveSourceETag =
            request.sourceETag ?? source.etag ?? undefined
        const effectiveLastModified =
            request.sourceLastModified ?? source.lastModified ?? undefined

        if (!request.sourceETag && effectiveSourceETag) {
            const derivedETag = computeRenditionETag({
                sourceETag: effectiveSourceETag,
                transform: request.transform,
                autoWebp,
            })
            if (ifNoneMatchMatches(request.ifNoneMatch, derivedETag)) {
                return {
                    kind: 'not-modified',
                    etag: derivedETag,
                    vary,
                    lastModified: effectiveLastModified,
                }
            }
        }

        try {
            const probeImage = sharp(source.bytes, {
                limitInputPixels: this.maxSrcResolutionPixels,
            })
            const metadata = await probeImage.metadata()
            const frameDimensions = resolveFrameDimensions(metadata)

            if (
                frameDimensions.width * frameDimensions.height >
                this.maxSrcResolutionPixels
            ) {
                throw new ImageRenderError(
                    422,
                    'SourceResolutionExceeded',
                    `Source image resolution exceeds ${MAX_SRC_RESOLUTION_MEGAPIXELS} MP limit`,
                )
            }

            const outputFormat = resolveOutputFormat({
                requestedFormat: request.transform.format,
                autoWebp,
                sourceFormat: metadata.format,
                hasAlpha: Boolean(metadata.hasAlpha),
            })

            const sourceFormat = metadata.format?.toLowerCase()
            const pageCount = metadata.pages ?? 1
            const isAnimatedInput =
                pageCount > 1 &&
                sourceFormat !== undefined &&
                ANIMATED_INPUT_FORMATS.has(sourceFormat)
            const preserveAnimation =
                isAnimatedInput && ANIMATED_OUTPUT_FORMATS.has(outputFormat)

            if (preserveAnimation) {
                const totalAnimatedPixels =
                    frameDimensions.width * frameDimensions.height * pageCount
                if (totalAnimatedPixels > this.maxAnimatedTotalPixels) {
                    throw new ImageRenderError(
                        422,
                        'SourceResolutionExceeded',
                        `Animated image total resolution exceeds ${MAX_ANIMATED_TOTAL_MEGAPIXELS} MP limit across frames`,
                    )
                }
            }

            // When the output preserves animation, use raw frame dimensions
            // and skip EXIF auto-orientation. Single-frame output uses .rotate().
            const { width: sourceWidth, height: sourceHeight } =
                preserveAnimation
                    ? frameDimensions
                    : resolveOrientedDimensions(metadata)

            const image = preserveAnimation
                ? sharp(source.bytes, {
                      animated: true,
                      limitInputPixels: this.maxAnimatedTotalPixels,
                  })
                : probeImage

            let pipeline = preserveAnimation ? image : image.rotate()
            const resizeOptions = buildSharpResizeOptions({
                transform: request.transform,
                sourceWidth,
                sourceHeight,
            })
            if (resizeOptions) {
                pipeline = pipeline.resize(resizeOptions)
            }

            pipeline = applyOutputFormat(
                pipeline,
                outputFormat,
                request.transform.quality,
            )

            const bytes = await pipeline.toBuffer()
            const etag = effectiveSourceETag
                ? computeRenditionETag({
                      sourceETag: effectiveSourceETag,
                      transform: request.transform,
                      autoWebp,
                  })
                : `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"`

            if (ifNoneMatchMatches(request.ifNoneMatch, etag)) {
                return {
                    kind: 'not-modified',
                    etag,
                    vary,
                    lastModified: effectiveLastModified,
                }
            }

            return {
                kind: 'rendered',
                bytes,
                contentType: FORMAT_TO_CONTENT_TYPE[outputFormat],
                etag,
                vary,
                lastModified: effectiveLastModified,
            }
        } catch (error) {
            throw classifySharpError(error)
        }
    }
}
