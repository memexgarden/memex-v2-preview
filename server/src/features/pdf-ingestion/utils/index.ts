import { createHash } from 'node:crypto'
import { normalizePdfPublishedAt } from '@app/common/features/page-interactions/utils/normalize-pdf-published-at'
import {
    getGlobalImageAssetPath,
    getPdfImageSelectorStoragePath,
} from '@app/common/utils/image-url'
import {
    buildPdfImageIdentity,
    mapPdfContentIdDeterministicSync,
    mapPdfImageSelectorContentIdDeterministicSync,
    mapUserLibraryIdDeterministicSync,
} from '@app/common/features/page-interactions/id-policy'
import type { Json } from '@app/common/storage/database.types'
import type { PdfContentEntity } from '@app/common/features/page-interactions/types'
import { mapTimestamps } from '@app/common/storage/database-helpers'
import type {
    PdfIngestionInitializeInput,
    PdfInitializedContentEntity,
} from '../services'
import type {
    PdfLlmUsage,
    PdfRect,
    PdfMatrix,
    PdfFileMetadata,
    PdfRasterImage,
    PdfPositionCandidates,
    PdfCoverCrop,
    PdfMetadata,
    PdfStoredContentEntity,
    PdfClaimedPageRow,
} from '../types'

export {
    buildPdfImageIdentity,
    getGlobalImageAssetPath,
    normalizePdfPublishedAt,
}

export const DEFAULT_PDF_VISION_MODEL = 'qwen/qwen3.5-flash-02-23'
export const DEFAULT_PDF_VISION_MODEL_FALLBACK = 'qwen/qwen3.6-35b-a3b'
export const DEFAULT_PDF_VISION_PROMPT = [
    'Transcribe this PDF page verbatim in markdown. Preserve equations, tables, and structure.',
    'For each non-text visual element such as a figure, diagram, chart, photo, or extracted raster image, insert a standalone image marker block exactly where the visual appears in reading order.',
    'Treat clearly separated panels, subfigures, side-by-side plots, or multiple charts inside one figure as separate visual elements with separate marker blocks, even when they share one caption. Do not merge distinct graphs into one marker just because they appear next to each other.',
    'For chart and graph markers, include the visible title, axis labels, units, legend entries, plotted series or distribution shape, and important numeric annotations when readable.',
    'Use this exact marker format, with the index starting at 1 for this page and increasing by 1 for each visual element:',
    '<memex_pdf_image index="1" type="figure|diagram|chart|photo|table|other" source_ref="none">',
    'Concise textual representation of the visual, including any visible labels, legends, axes, and important text.',
    '</memex_pdf_image>',
    'Replace the sample index and type with the correct values. If an extracted image reference ID is provided for the visual, replace source_ref with that exact [ImageRef:<id>] including the square brackets and prefix; otherwise keep source_ref="none". Do not use markdown image syntax. If a page has no visual elements, do not include any image marker blocks.',
].join('\n')
export const PDF_RENDER_DPI = 150
export const MAX_EXTRACTED_RASTER_IMAGES_PER_PAGE = 3
export const MIN_RASTER_WIDTH = 24
export const MIN_RASTER_HEIGHT = 24
export const MIN_RASTER_AREA = 1600
export const DEFAULT_PDF_SOURCE_STORAGE_BUCKET = 'pdf-assets'
export const LEGACY_PDF_SOURCE_STORAGE_BUCKET = 'images'
export const DEFAULT_PDF_PAGE_ASSET_STORAGE_BUCKET = 'pdf-assets'
export const DEFAULT_PDF_COVER_STORAGE_BUCKET = 'images'
export const PDF_COVER_ASPECT_RATIO = 16 / 9
export const PDF_COVER_WHITE_PIXEL_THRESHOLD = 245
export const PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_RATIO = 0.01
export const PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_PIXELS = 3
export const PDF_COVER_TOP_WHITESPACE_MIN_RATIO = 0.08
export const PDF_COVER_TOP_WHITESPACE_PADDING_PX = 24
export const PDF_COVER_MAX_TOP_OFFSET_RATIO = 0.35
export const MAX_POSITION_VECTOR_METADATA_ENTRIES = 20
export const PDF_PAGE_LANE_ACTIVE_LIMIT = 20
export const LARGE_PDF_LANE_CHUNK_SIZE = 40
export const DEFAULT_PAGE_JOB_MAX_ATTEMPTS = 5
export const DEFAULT_PAGE_JOB_RETRY_BASE_DELAY_MS = 30_000
export const MAX_PAGE_JOB_RETRY_DELAY_MS = 30 * 60 * 1000
export const PDF_METADATA_EXTRACTION_PAGE_LIMIT = 2
export const PDF_METADATA_EXTRACTION_MAX_CHARS = 12000
export const PDF_GENERATED_ABSTRACT_TARGET_WORDS = 200
export const MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH = 4000
export const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function emptyPdfLlmUsage() {
    return {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
    }
}

export function createPdfOpenRouterChatModelConfig(model: string) {
    const primary = String(model ?? '').trim()
    return {
        primary,
        fallback:
            primary === DEFAULT_PDF_VISION_MODEL
                ? DEFAULT_PDF_VISION_MODEL_FALLBACK
                : primary,
    }
}

export function mapPdfContentIdDeterministicForWorker({
    fingerprint,
}: {
    fingerprint: string
}) {
    return mapPdfContentIdDeterministicSync({ fingerprint })
}

export function mapUserLibraryIdDeterministicForWorker({
    userId,
    contentId,
}: {
    userId: string
    contentId: string
}) {
    return mapUserLibraryIdDeterministicSync({ userId, contentId })
}

export function getErrorMessage(error: unknown) {
    if (
        error instanceof Error &&
        error.message.trim().length > 0 &&
        error.message !== '{}'
    ) {
        return error.message
    }
    if (
        error &&
        typeof error === 'object' &&
        'message' in error &&
        typeof error.message === 'string' &&
        error.message.trim().length > 0 &&
        error.message !== '{}'
    ) {
        return error.message
    }
    if (typeof error === 'string' && error.trim().length > 0) {
        return error
    }

    try {
        const serialized = JSON.stringify(error)
        if (serialized && serialized !== '{}') {
            return serialized
        }
    } catch {
        // Fall through to String(error).
    }

    const fallback = String(error)
    if (fallback && fallback !== '[object Object]') {
        return fallback
    }

    const constructorName =
        error && typeof error === 'object' ? error.constructor?.name : ''
    return constructorName && constructorName !== 'Object'
        ? `Unknown ${constructorName} thrown by PDF ingestion runner`
        : 'Unknown object thrown by PDF ingestion runner'
}

export function truncateErrorMessage(message: string) {
    if (message.length <= MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH) {
        return message
    }

    return `${message.slice(0, MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH - 3)}...`
}

export function normalizeErrorBodyForStorage(body: string) {
    const trimmed = body.trim()
    if (!trimmed) {
        return null
    }

    try {
        return JSON.stringify(JSON.parse(trimmed))
    } catch {
        return trimmed
    }
}

export function getPageJobErrorMessage(error: unknown) {
    const message = getErrorMessage(error)
    if (!error || typeof error !== 'object') {
        return truncateErrorMessage(message)
    }

    const status =
        'status' in error &&
        typeof error.status === 'number' &&
        Number.isFinite(error.status)
            ? error.status
            : null
    const body =
        'body' in error && typeof error.body === 'string'
            ? normalizeErrorBodyForStorage(error.body)
            : null
    const isProviderApiError =
        ('name' in error && error.name === 'OpenRouterApiError') ||
        status != null ||
        body != null

    if (!isProviderApiError) {
        return truncateErrorMessage(message)
    }

    const statusPrefix = status == null ? '' : ` status=${status}`
    const bodySuffix = body && body !== message ? ` body=${body}` : ''
    return truncateErrorMessage(
        `OpenRouter API error${statusPrefix}: ${message}${bodySuffix}`,
    )
}

export function normalizeError(error: unknown, context: string = '') {
    if (error instanceof Error) {
        return error
    }

    const message = getErrorMessage(error)
    const wrappedError = new Error(context ? `${context}: ${message}` : message)
    if (error && typeof error === 'object') {
        wrappedError.cause = error
        for (const key of ['code', 'details', 'hint']) {
            if (key in error) {
                Object.assign(wrappedError, { [key]: Reflect.get(error, key) })
            }
        }
    }

    return wrappedError
}

export function throwIfDatabaseError(error: unknown, context: string) {
    if (error) {
        throw normalizeError(error, context)
    }
}

export function toBase64(bytes: Uint8Array) {
    return Buffer.from(bytes).toString('base64')
}

export function crc32(bytes: Uint8Array) {
    let crc = 0xffffffff
    for (const byte of bytes) {
        crc ^= byte
        for (let i = 0; i < 8; i += 1) {
            const mask = -(crc & 1)
            crc = (crc >>> 1) ^ (0xedb88320 & mask)
        }
    }
    return (crc ^ 0xffffffff) >>> 0
}

export function pngChunk(type: string, data: Uint8Array) {
    const chunkType = new TextEncoder().encode(type)
    const chunk = new Uint8Array(8 + data.byteLength + 4)
    const view = new DataView(chunk.buffer)

    view.setUint32(0, data.byteLength)
    chunk.set(chunkType, 4)
    chunk.set(data, 8)

    const crcInput = new Uint8Array(chunkType.byteLength + data.byteLength)
    crcInput.set(chunkType, 0)
    crcInput.set(data, chunkType.byteLength)
    view.setUint32(8 + data.byteLength, crc32(crcInput))

    return chunk
}

export async function deflate(bytes: Uint8Array) {
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(bytes)
            controller.close()
        },
    })
    const compressed = stream.pipeThrough(new CompressionStream('deflate'))
    const buffer = await new Response(compressed).arrayBuffer()
    return new Uint8Array(buffer)
}

export async function encodeRawImageToPng({
    data,
    width,
    height,
    channels,
}: {
    data: Uint8ClampedArray
    width: number
    height: number
    channels: number
}) {
    const bytesPerPixel = channels
    const rowStride = width * bytesPerPixel
    const raw = new Uint8Array((rowStride + 1) * height)

    for (let y = 0; y < height; y += 1) {
        const sourceOffset = y * rowStride
        const targetOffset = y * (rowStride + 1)
        raw[targetOffset] = 0
        raw.set(
            data.subarray(sourceOffset, sourceOffset + rowStride),
            targetOffset + 1,
        )
    }

    const colorType = channels === 1 ? 0 : channels === 3 ? 2 : 6
    const ihdr = new Uint8Array(13)
    const view = new DataView(ihdr.buffer)
    view.setUint32(0, width)
    view.setUint32(4, height)
    ihdr[8] = 8
    ihdr[9] = colorType
    ihdr[10] = 0
    ihdr[11] = 0
    ihdr[12] = 0

    const idat = await deflate(raw)
    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const ihdrChunk = pngChunk('IHDR', ihdr)
    const idatChunk = pngChunk('IDAT', idat)
    const iendChunk = pngChunk('IEND', new Uint8Array())

    const png = new Uint8Array(
        signature.byteLength +
            ihdrChunk.byteLength +
            idatChunk.byteLength +
            iendChunk.byteLength,
    )
    let offset = 0
    png.set(signature, offset)
    offset += signature.byteLength
    png.set(ihdrChunk, offset)
    offset += ihdrChunk.byteLength
    png.set(idatChunk, offset)
    offset += idatChunk.byteLength
    png.set(iendChunk, offset)
    return png
}

export function shouldKeepExtractedRasterImage(image: PdfRasterImage) {
    if (image.width < MIN_RASTER_WIDTH || image.height < MIN_RASTER_HEIGHT) {
        return false
    }
    if (image.width * image.height < MIN_RASTER_AREA) {
        return false
    }
    return true
}

export function rectToArray(rect: unknown): PdfRect | null {
    if (Array.isArray(rect) && rect.length >= 4) {
        return rect.slice(0, 4).map((value) => Number(value)) as PdfRect
    }
    if (!rect || typeof rect !== 'object') {
        return null
    }

    const candidates = [
        ['x0', 'y0', 'x1', 'y1'],
        ['x', 'y', 'width', 'height'],
        [0, 1, 2, 3],
    ]
    for (const keys of candidates) {
        const values = keys.map((key) => Reflect.get(rect, key))
        if (values.every((value) => Number.isFinite(Number(value)))) {
            if (keys[2] === 'width') {
                const [x, y, width, height] = values.map((value) =>
                    Number(value),
                )
                return [x, y, x + width, y + height]
            }
            return values.map((value) => Number(value)) as PdfRect
        }
    }

    return null
}

export function matrixToArray(matrix: unknown): PdfMatrix | null {
    if (Array.isArray(matrix) && matrix.length >= 6) {
        return matrix.slice(0, 6).map((value) => Number(value)) as PdfMatrix
    }
    if (!matrix || typeof matrix !== 'object') {
        return null
    }
    const values = ['a', 'b', 'c', 'd', 'e', 'f'].map((key) =>
        Reflect.get(matrix, key),
    )
    if (values.every((value) => Number.isFinite(Number(value)))) {
        return values.map((value) => Number(value)) as PdfMatrix
    }
    return null
}

export function normalizeBBox({
    bbox,
    pageBounds,
}: {
    bbox: PdfRect | null
    pageBounds: PdfRect | null
}) {
    if (!bbox || !pageBounds) {
        return null
    }
    const [pageX0, pageY0, pageX1, pageY1] = pageBounds
    const [x0, y0, x1, y1] = bbox
    const pageWidth = pageX1 - pageX0
    const pageHeight = pageY1 - pageY0
    if (pageWidth === 0 || pageHeight === 0) {
        return null
    }
    return {
        x: (x0 - pageX0) / pageWidth,
        y: (y0 - pageY0) / pageHeight,
        width: (x1 - x0) / pageWidth,
        height: (y1 - y0) / pageHeight,
    }
}

export function rectsIntersect(left: PdfRect | null, right: PdfRect | null) {
    if (!left || !right) {
        return false
    }
    return !(
        left[2] < right[0] ||
        right[2] < left[0] ||
        left[3] < right[1] ||
        right[3] < left[1]
    )
}

export function buildPdfImagePositionMetadata({
    positionCandidates,
    image,
    imageIndex,
}: {
    positionCandidates: PdfPositionCandidates
    image: PdfRasterImage
    imageIndex: number
}) {
    const matchingDimensions = positionCandidates.imageBlocks.filter(
        (candidate) =>
            candidate.image_dimensions.width === image.width &&
            candidate.image_dimensions.height === image.height,
    )
    const matchedBlock =
        matchingDimensions[imageIndex - 1] ??
        positionCandidates.imageBlocks[imageIndex - 1] ??
        null

    if (!matchedBlock) {
        return {
            source: 'unmatched',
            page_bounds: positionCandidates.pageBounds,
            image_dimensions: {
                width: image.width,
                height: image.height,
            },
            match_strategy: 'none',
            match_confidence: 'none',
        }
    }

    const nearbyVectors = positionCandidates.vectors
        .filter((vector) => rectsIntersect(vector.bbox, matchedBlock.bbox))
        .slice(0, MAX_POSITION_VECTOR_METADATA_ENTRIES)

    return {
        source: 'mupdf_structured_text',
        page_bounds: positionCandidates.pageBounds,
        bbox: matchedBlock.bbox,
        normalized_bbox: normalizeBBox({
            bbox: matchedBlock.bbox,
            pageBounds: positionCandidates.pageBounds,
        }),
        transform: matchedBlock.transform,
        image_dimensions: matchedBlock.image_dimensions,
        match_strategy:
            matchingDimensions.length > 0 ? 'dimensions_and_order' : 'order',
        match_confidence: matchingDimensions.length > 0 ? 'high' : 'medium',
        ...(nearbyVectors.length > 0 ? { nearby_vectors: nearbyVectors } : {}),
    }
}

export function buildPdfImageSelectorContentId({
    pdfContentEntityId,
    pageNumber,
    imageIndex,
}: {
    pdfContentEntityId: string
    pageNumber: number
    imageIndex: number
}) {
    return mapPdfImageSelectorContentIdDeterministicSync({
        pdfContentEntityId,
        pageNumber,
        imageIndex,
    })
}

export function buildPdfImageStorageObjectPath({
    pdfContentEntityId,
    imageSelectorContentEntityId,
}: {
    pdfContentEntityId: string
    imageSelectorContentEntityId: string
}) {
    return getPdfImageSelectorStoragePath({
        pdfContentEntityId,
        imageSelectorContentEntityId,
    })
}

export function buildPdfCoverTopCrop(params: {
    width: number
    height: number
    aspectRatio?: number
    topOffset?: number
}): PdfCoverCrop {
    const sourceWidth = Math.max(1, Math.floor(params.width))
    const sourceHeight = Math.max(1, Math.floor(params.height))
    const aspectRatio = params.aspectRatio ?? PDF_COVER_ASPECT_RATIO
    const sourceAspectRatio = sourceWidth / sourceHeight

    if (sourceAspectRatio >= aspectRatio) {
        const cropWidth = Math.max(1, Math.floor(sourceHeight * aspectRatio))
        const x = Math.floor((sourceWidth - cropWidth) / 2)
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
        }
    }

    const cropHeight = Math.max(1, Math.floor(sourceWidth / aspectRatio))
    const maxY = Math.max(0, sourceHeight - cropHeight)
    const y = Math.min(maxY, Math.max(0, Math.floor(params.topOffset ?? 0)))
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
    }
}

export function isPdfCoverWhitePixel(
    pixels: Uint8Array | Uint8ClampedArray,
    index: number,
    components: number,
) {
    return (
        pixels[index] >= PDF_COVER_WHITE_PIXEL_THRESHOLD &&
        pixels[index + 1] >= PDF_COVER_WHITE_PIXEL_THRESHOLD &&
        pixels[index + 2] >= PDF_COVER_WHITE_PIXEL_THRESHOLD &&
        (components < 4 || pixels[index + 3] >= PDF_COVER_WHITE_PIXEL_THRESHOLD)
    )
}

export function detectPdfCoverContentTopOffset(params: {
    width: number
    height: number
    components?: number
    stride?: number
    pixels?: Uint8Array | Uint8ClampedArray
}) {
    const width = Math.max(1, Math.floor(params.width))
    const height = Math.max(1, Math.floor(params.height))
    const components = Math.max(1, Math.floor(params.components ?? 3))
    if (components < 3 || params.pixels == null) {
        return 0
    }
    const providedStride = Math.floor(params.stride ?? 0)
    const stride =
        Number.isFinite(providedStride) && providedStride > 0
            ? Math.max(width * components, providedStride)
            : width * components
    const pixels = params.pixels
    const columnStep = Math.max(1, Math.floor(width / 600))
    const sampledColumns = Math.ceil(width / columnStep)
    const minNonWhitePixels = Math.max(
        PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_PIXELS,
        Math.ceil(sampledColumns * PDF_COVER_CONTENT_ROW_MIN_NON_WHITE_RATIO),
    )
    const minWhitespaceHeight = Math.max(
        PDF_COVER_TOP_WHITESPACE_PADDING_PX * 2,
        Math.floor(height * PDF_COVER_TOP_WHITESPACE_MIN_RATIO),
    )

    for (let y = 0; y < height; y += 1) {
        const rowStart = y * stride
        let nonWhitePixels = 0

        for (let x = 0; x < width; x += columnStep) {
            const index = rowStart + x * components
            if (!isPdfCoverWhitePixel(pixels, index, components)) {
                nonWhitePixels += 1
                if (nonWhitePixels >= minNonWhitePixels) {
                    if (y < minWhitespaceHeight) {
                        return 0
                    }

                    return Math.max(0, y - PDF_COVER_TOP_WHITESPACE_PADDING_PX)
                }
            }
        }
    }

    return 0
}

export function buildPdfImageSelectorPayload({
    pdfContentEntityId,
    pageNumber,
    imageIndex,
    image,
    imagePng,
    position,
}: {
    pdfContentEntityId: string
    pageNumber: number
    imageIndex: number
    image: PdfRasterImage
    imagePng: Uint8Array
    position: PdfMetadata
}) {
    const imageIdentity = buildPdfImageIdentity({
        pdfContentEntityId,
        pageNumber,
        imageIndex,
    })
    const imageSelectorContentEntityId = buildPdfImageSelectorContentId({
        pdfContentEntityId,
        pageNumber,
        imageIndex,
    })
    return {
        data: {
            id: imageSelectorContentEntityId,
            type: 'selector' as const,
            selector_type: 'image' as const,
            target_id: pdfContentEntityId,
            external_id: imageIdentity,
            color: 1,
            asset_type: 'extracted_raster',
            mime_type: 'image/png',
            width: image.width,
            height: image.height,
            byte_length: imagePng.byteLength,
            pageStart: pageNumber,
            pageEnd: pageNumber,
            media_index: imageIndex,
            unpdf_image_key: image.key,
            position,
        },
        sourceContentId: pdfContentEntityId,
        skipUserLibrary: true,
        skipBilling: true,
        waitForEnrichment: false,
        waitForIndexing: false,
    }
}

export function extractPageMarkdown(content: string) {
    const trimmed = (content ?? '').trim()
    return trimmed.length > 0 ? trimmed : '_Empty model response._'
}

export function normalizeOpenRouterMessageContent(content: unknown) {
    if (typeof content === 'string') {
        return content
    }
    if (!Array.isArray(content)) {
        return ''
    }
    return content
        .map((entry) => {
            if (!entry || typeof entry !== 'object') {
                return ''
            }
            if (
                'type' in entry &&
                entry.type === 'text' &&
                'text' in entry &&
                typeof entry.text === 'string'
            ) {
                return entry.text
            }
            return ''
        })
        .join('\n')
        .trim()
}

export function normalizeMetadataString(
    value: unknown,
    maxLength: number = 4000,
) {
    if (typeof value !== 'string') {
        return null
    }

    const normalized = value.replace(/\s+/g, ' ').trim()
    if (!normalized) {
        return null
    }

    return normalized.slice(0, maxLength)
}

export function normalizeConfidence(value: unknown) {
    return value === 'high' || value === 'medium' || value === 'low'
        ? value
        : 'low'
}

export function normalizeAbstractSource(value: unknown) {
    return value === 'explicit' || value === 'generated' ? value : null
}

export function normalizeAuthors(value: unknown) {
    if (!Array.isArray(value)) {
        return []
    }

    return [
        ...new Set(
            value
                .map((author) => normalizeMetadataString(author, 200))
                .filter((author) => author && author.length > 0),
        ),
    ].slice(0, 30)
}

export function normalizePublicationDate(value: unknown) {
    const normalized = normalizeMetadataString(value, 200)
    if (!normalized) {
        return null
    }

    return normalizePdfPublishedAt(normalized) ? normalized : null
}

export function splitPdfAuthorMetadata(author: unknown) {
    const normalizedAuthor = normalizeMetadataString(author, 1000)
    if (!normalizedAuthor) {
        return []
    }

    return normalizeAuthors(
        normalizedAuthor
            .split(/\s*(?:,|;|\band\b)\s*/i)
            .map((item) => item.trim()),
    )
}

export function extractPdfFileMetadataPatch({
    fileMetadata,
    totalPages,
}: {
    fileMetadata: PdfFileMetadata
    totalPages: number
}) {
    try {
        const getMetadataString = (key: string) => {
            const value = fileMetadata[key as keyof PdfFileMetadata]
            return normalizeMetadataString(value)
        }
        const pdfFileMetadata = Object.fromEntries(
            Object.entries({
                Title: getMetadataString('Title'),
                Author: getMetadataString('Author'),
                Subject: getMetadataString('Subject'),
                Keywords: getMetadataString('Keywords'),
                Creator: getMetadataString('Creator'),
                Producer: getMetadataString('Producer'),
                CreationDate: getMetadataString('CreationDate'),
                ModDate: getMetadataString('ModDate'),
            }).filter(([, value]) => value != null),
        )
        const title = normalizeMetadataString(pdfFileMetadata.Title, 500)
        const authors = splitPdfAuthorMetadata(pdfFileMetadata.Author)
        const keywords = normalizeMetadataString(pdfFileMetadata.Keywords, 1000)
        const date = normalizeMetadataString(
            pdfFileMetadata.CreationDate ?? pdfFileMetadata.ModDate,
            200,
        )

        return {
            page_count: totalPages,
            pdf_file_metadata: pdfFileMetadata,
            ...(title && !looksLikeGenericPdfTitle(title) ? { title } : {}),
            ...(authors.length > 0 ? { authors } : {}),
            ...(keywords ? { keywords } : {}),
            ...(date ? { published_at: normalizePdfPublishedAt(date) } : {}),
        }
    } catch {
        return {
            page_count: totalPages,
            pdf_file_metadata: {},
        }
    }
}

export function getPdfIngestionJobOptions(jobRow: { options?: Json }) {
    return pdfMetadataObject(jobRow?.options)
}

export function getPdfIngestionJobSourceUrl(jobRow: { options?: Json }) {
    const sourceUrl = getPdfIngestionJobOptions(jobRow).source_url
    if (typeof sourceUrl !== 'string' || sourceUrl.trim().length === 0) {
        return null
    }

    try {
        const parsedUrl = new URL(sourceUrl.trim())
        return parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:'
            ? parsedUrl.toString()
            : null
    } catch {
        return null
    }
}

export function normalizePdfSourceFileName(sourceFileName: unknown) {
    const fallback = 'source.pdf'
    const trimmed =
        typeof sourceFileName === 'string' ? sourceFileName.trim() : ''
    if (!trimmed) {
        return fallback
    }

    const withoutPath = trimmed.replaceAll('\\', '/').split('/').pop()?.trim()
    if (!withoutPath || withoutPath === '.' || withoutPath === '..') {
        return fallback
    }

    const printable = Array.from(withoutPath)
        .filter((character) => {
            const codePoint = character.codePointAt(0) ?? 0
            return codePoint >= 32
        })
        .join('')
    const sanitized = printable.replaceAll(/[^\w .()+,=@[\]{}~-]/g, '_').trim()
    return sanitized || fallback
}

export function getPdfIngestionSourceFileName(jobRow: {
    options?: Json
    source_storage_path: string
}) {
    const options = getPdfIngestionJobOptions(jobRow)
    if (typeof options.source_file_name === 'string') {
        return normalizePdfSourceFileName(options.source_file_name)
    }

    return normalizePdfSourceFileName(jobRow.source_storage_path)
}

export function getCanonicalPdfSourceStoragePath({
    contentEntityId,
}: {
    contentEntityId: string
}) {
    return `${contentEntityId}/${contentEntityId}.pdf`
}

export function hasPdfMagicBytes(bytes: Uint8Array) {
    return (
        bytes.length >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d
    )
}

export function hashPdfBytes(bytes: Uint8Array) {
    return createHash('sha256').update(bytes).digest('hex')
}

export function isUniqueConstraintError(error: unknown) {
    if (!error || typeof error !== 'object') {
        return false
    }
    const code =
        'code' in error && typeof error.code === 'string' ? error.code : ''
    const message =
        'message' in error && typeof error.message === 'string'
            ? error.message
            : ''
    return code === '23505' || message.toLowerCase().includes('duplicate key')
}

export function mergeSourceUrls(left: unknown, right: unknown) {
    return [
        ...new Set(
            [
                ...(Array.isArray(left) ? left : []),
                ...(Array.isArray(right) ? right : []),
            ]
                .map((url) => (typeof url === 'string' ? url.trim() : ''))
                .filter(Boolean),
        ),
    ]
}

export function contentEntityRowToPdfEntity(
    row: PdfStoredContentEntity,
): PdfInitializedContentEntity {
    const metadata = pdfMetadataObject(
        row.metadata,
    ) as Partial<PdfContentEntity>
    return {
        ...metadata,
        status: row.lifecycle_status ?? undefined,
        id: row.id,
        contentEntityId: row.id,
        type: 'pdf',
        external_id: row.external_id ?? undefined,
        user_id: row.user_id ?? undefined,
        ...mapTimestamps(row),
    }
}

export function stripContentEntityColumns(
    metadata: Partial<PdfContentEntity> | undefined,
) {
    const stripped: Record<string, unknown> = { ...(metadata ?? {}) }
    for (const key of [
        'id',
        'contentEntityId',
        'type',
        'external_id',
        'user_id',
        'created_at',
        'updated_at',
        'tag_ids',
        'reference_content_ids',
        'full_text',
        'status',
        'lifecycle_status',
    ]) {
        delete stripped[key]
    }
    return stripped as PdfMetadata
}

export function resolveInitializeSourceUrl(
    payload: PdfIngestionInitializeInput,
) {
    const rawUrl =
        typeof payload?.sourceUrl === 'string'
            ? payload.sourceUrl.trim()
            : typeof payload?.metadata?.url === 'string'
              ? payload.metadata.url.trim()
              : ''
    if (!rawUrl) {
        return null
    }

    const parsedUrl = new URL(rawUrl)
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return null
    }
    return parsedUrl.toString()
}

export function getSourceUrlsForInitialize({
    payload,
    sourceUrl,
}: {
    payload: PdfIngestionInitializeInput
    sourceUrl?: string | null
}) {
    return [
        ...new Set(
            [
                ...(Array.isArray(payload?.metadata?.source_urls)
                    ? payload.metadata.source_urls
                    : []),
                sourceUrl,
            ]
                .map((url) => (typeof url === 'string' ? url.trim() : ''))
                .filter(Boolean),
        ),
    ]
}

export function escapeLooseBackslashesInJsonStrings(jsonText: string) {
    let result = ''
    let inString = false

    for (let index = 0; index < jsonText.length; index += 1) {
        const char = jsonText[index]

        if (!inString) {
            result += char
            if (char === '"') {
                inString = true
            }
            continue
        }

        if (char === '"') {
            result += char
            inString = false
            continue
        }

        if (char !== '\\') {
            result += char
            continue
        }

        const next = jsonText[index + 1]
        if (
            next === '"' ||
            next === '\\' ||
            next === '/' ||
            next === 'f' ||
            next === 'n' ||
            next === 'r' ||
            next === 't'
        ) {
            result += `${char}${next}`
            index += 1
            continue
        }

        if (
            next === 'u' &&
            /^[0-9a-fA-F]{4}$/.test(jsonText.slice(index + 2, index + 6))
        ) {
            result += jsonText.slice(index, index + 6)
            index += 5
            continue
        }

        result += '\\\\'
    }

    return result
}

export function parseJsonObjectCandidate(
    candidate: string,
): PdfMetadata | null {
    try {
        const parsed: unknown = JSON.parse(candidate)
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as PdfMetadata)
            : null
    } catch {
        // Retry with loose backslashes escaped, such as the one in \sqrt.
        // This repair runs only if the first JSON parse fails.
    }

    try {
        const parsed: unknown = JSON.parse(
            escapeLooseBackslashesInJsonStrings(candidate),
        )
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as PdfMetadata)
            : null
    } catch {
        return null
    }
}

export function extractJsonObject(text: string): PdfMetadata | null {
    const trimmed = (text ?? '').trim()
    if (!trimmed) {
        return null
    }

    const parsed = parseJsonObjectCandidate(trimmed)
    if (parsed) {
        return parsed
    }

    const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
    if (fencedMatch?.[1]) {
        const parsedFence = parseJsonObjectCandidate(fencedMatch[1].trim())
        if (parsedFence) {
            return parsedFence
        }
    }

    const firstBrace = trimmed.indexOf('{')
    const lastBrace = trimmed.lastIndexOf('}')
    if (firstBrace < 0 || lastBrace <= firstBrace) {
        return null
    }

    return parseJsonObjectCandidate(trimmed.slice(firstBrace, lastBrace + 1))
}

export function parsePdfMetadataExtractionResponse(text: string) {
    const parsed = extractJsonObject(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null
    }

    const confidence = pdfMetadataObject(parsed.confidence)
    const title = normalizeMetadataString(parsed.title, 500)
    const authors = normalizeAuthors(parsed.authors)
    const abstract = normalizeMetadataString(parsed.abstract, 3000)
    const abstractSource = normalizeAbstractSource(parsed.abstract_source)
    const date = normalizePublicationDate(parsed.date)

    return {
        title,
        authors,
        date,
        abstract,
        abstract_source: abstract ? (abstractSource ?? 'generated') : null,
        confidence: {
            title: normalizeConfidence(confidence.title),
            authors: normalizeConfidence(confidence.authors),
            date: normalizeConfidence(confidence.date),
            abstract: normalizeConfidence(confidence.abstract),
        },
    }
}

export function looksLikeGenericPdfTitle(title: unknown) {
    const normalized = normalizeMetadataString(title, 500)
    if (!normalized) {
        return true
    }

    const lower = normalized.toLowerCase()
    if (
        lower === 'untitled pdf' ||
        lower === 'untitled' ||
        lower === 'source.pdf' ||
        lower === 'full text' ||
        lower === 'research article' ||
        lower === 'microsoft word'
    ) {
        return true
    }

    if (/^https?:\/\//i.test(normalized) || /^doi[:\s]/i.test(normalized)) {
        return true
    }

    if (/^[^\s]+\.pdf$/i.test(normalized)) {
        return true
    }

    return normalized.length < 4 || normalized.length > 240
}

export function chooseBestPdfTitle({
    fileTitle,
    llmTitle,
    llmConfidence,
}: {
    fileTitle: string | null
    llmTitle: string | null
    llmConfidence: string
}) {
    const normalizedFileTitle = normalizeMetadataString(fileTitle, 500)
    const normalizedLlmTitle = normalizeMetadataString(llmTitle, 500)
    const llmTitleUsable =
        normalizedLlmTitle &&
        !looksLikeGenericPdfTitle(normalizedLlmTitle) &&
        (llmConfidence === 'high' || llmConfidence === 'medium')
    const fileTitleUsable =
        normalizedFileTitle && !looksLikeGenericPdfTitle(normalizedFileTitle)

    if (llmTitleUsable) {
        return {
            title: normalizedLlmTitle,
            source: 'llm_first_pages',
        }
    }

    if (fileTitleUsable) {
        return {
            title: normalizedFileTitle,
            source: 'pdf_file_metadata',
        }
    }

    return {
        title: normalizedLlmTitle || normalizedFileTitle || 'Untitled PDF',
        source: normalizedLlmTitle
            ? 'llm_first_pages'
            : normalizedFileTitle
              ? 'pdf_file_metadata'
              : 'fallback',
    }
}

export function getPdfMetadataRequiredPageCount(totalPages: number) {
    const parsedTotalPages = Number(totalPages)
    if (!Number.isFinite(parsedTotalPages)) {
        return PDF_METADATA_EXTRACTION_PAGE_LIMIT
    }

    const wholePageCount = Math.floor(parsedTotalPages)
    if (wholePageCount <= 0) {
        return 0
    }

    return Math.min(PDF_METADATA_EXTRACTION_PAGE_LIMIT, wholePageCount)
}

export function hasCompletedPdfMetadataExtraction(metadata: PdfMetadata) {
    const llmMetadata = metadata?.pdf_llm_metadata
    return Boolean(
        llmMetadata &&
        typeof llmMetadata === 'object' &&
        !Array.isArray(llmMetadata) &&
        typeof llmMetadata.extracted_at === 'string' &&
        llmMetadata.extracted_at.trim().length > 0,
    )
}

export function calculatePageRetryDelayMs(nextAttempt: number) {
    const exponent = Math.max(0, nextAttempt - 1)
    return Math.min(
        MAX_PAGE_JOB_RETRY_DELAY_MS,
        DEFAULT_PAGE_JOB_RETRY_BASE_DELAY_MS * 2 ** exponent,
    )
}

export function splitEvenly(total: number, laneCount: number) {
    const safeTotal = Math.max(0, Math.floor(Number(total) || 0))
    const safeLaneCount = Math.max(1, Math.floor(Number(laneCount) || 1))
    const baseSize = Math.floor(safeTotal / safeLaneCount)
    const remainder = safeTotal % safeLaneCount

    return Array.from(
        { length: safeLaneCount },
        (_unused, index) => baseSize + (index < remainder ? 1 : 0),
    )
}

export function buildPdfPageProcessingPlan(totalPages: number) {
    const safeTotalPages = Math.max(0, Math.floor(Number(totalPages) || 0))

    if (safeTotalPages <= PDF_PAGE_LANE_ACTIVE_LIMIT) {
        return {
            strategy: 'single-lane',
            totalPages: safeTotalPages,
            lanes: [
                {
                    laneIndex: 0,
                    initialClaimSize: safeTotalPages,
                    activeConcurrency: Math.max(1, safeTotalPages),
                    refillClaimSize: 0,
                    refillFromDatabase: false,
                },
            ],
        }
    }

    if (safeTotalPages <= 40) {
        return {
            strategy: 'split-lanes',
            totalPages: safeTotalPages,
            lanes: splitEvenly(safeTotalPages, 2).map(
                (claimSize, laneIndex) => ({
                    laneIndex,
                    initialClaimSize: claimSize,
                    activeConcurrency: Math.max(1, claimSize),
                    refillClaimSize: 0,
                    refillFromDatabase: false,
                }),
            ),
        }
    }

    if (safeTotalPages <= 80) {
        return {
            strategy: 'cached-split-lanes',
            totalPages: safeTotalPages,
            lanes: splitEvenly(safeTotalPages, 2).map(
                (claimSize, laneIndex) => ({
                    laneIndex,
                    initialClaimSize: claimSize,
                    activeConcurrency: Math.min(
                        PDF_PAGE_LANE_ACTIVE_LIMIT,
                        claimSize,
                    ),
                    refillClaimSize: 0,
                    refillFromDatabase: false,
                }),
            ),
        }
    }

    return {
        strategy: 'chunked-lanes',
        totalPages: safeTotalPages,
        lanes: Array.from({ length: 2 }, (_unused, laneIndex) => ({
            laneIndex,
            initialClaimSize: LARGE_PDF_LANE_CHUNK_SIZE,
            activeConcurrency: PDF_PAGE_LANE_ACTIVE_LIMIT,
            refillClaimSize: LARGE_PDF_LANE_CHUNK_SIZE,
            refillFromDatabase: true,
        })),
    }
}

export function addPdfUsage(
    left: unknown = {},
    right: unknown = {},
): PdfLlmUsage {
    const leftUsage = pdfMetadataObject(left)
    const rightUsage = pdfMetadataObject(right)
    return {
        prompt_tokens:
            Number(leftUsage.prompt_tokens ?? 0) +
            Number(rightUsage.prompt_tokens ?? 0),
        completion_tokens:
            Number(leftUsage.completion_tokens ?? 0) +
            Number(rightUsage.completion_tokens ?? 0),
        total_tokens:
            Number(leftUsage.total_tokens ?? 0) +
            Number(rightUsage.total_tokens ?? 0),
    }
}

export function addUsageToMap(
    usageByJobId: Map<string, PdfLlmUsage>,
    jobId: string,
    usage: PdfLlmUsage,
) {
    usageByJobId.set(jobId, addPdfUsage(usageByJobId.get(jobId), usage))
}

export function normalizeClaimedPageRow(row: PdfClaimedPageRow) {
    const contentEntityId =
        getCanonicalPdfContentEntityIdFromSourcePath(row.source_storage_path) ??
        row.content_entity_id

    return {
        ...row,
        id: row.ingestion_job_id,
        content_entity_id: contentEntityId,
        model: row.model,
        transcription_prompt: row.transcription_prompt,
        source_storage_path: row.source_storage_path,
        include_extracted_images: row.include_extracted_images,
    }
}

export function getCanonicalPdfContentEntityIdFromSourcePath(
    sourceStoragePath: string,
) {
    if (typeof sourceStoragePath !== 'string') {
        return null
    }

    const [firstSegment] = sourceStoragePath.split('/')
    if (!firstSegment || firstSegment === 'pending') {
        return null
    }

    return UUID_PATTERN.test(firstSegment) ? firstSegment : null
}

export function pdfMetadataObject(value: unknown): PdfMetadata {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as PdfMetadata)
        : {}
}
