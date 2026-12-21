import { basename } from 'node:path'
import type {
    PdfRenderServiceInterface,
    PdfSourceServiceInterface,
} from './services.ts'
import type { PdfScreenshotStorageInterface } from './storage.ts'
import type {
    PdfScreenshotInput,
    PdfScreenshotOutput,
    PdfScreenshotUpload,
} from './types.ts'

export const SCREENSHOT_BUCKET = 'images'
const DEFAULT_DPI = 200

export function normalizePageNumbers(
    values: number[] | undefined,
): number[] | undefined {
    if (values == null) {
        return undefined
    }

    const normalized = [...new Set(values)]
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value >= 1)
        .sort((a, b) => a - b)

    return normalized.length > 0 ? normalized : undefined
}

export function normalizePdfPath(value: string | undefined): string {
    const candidate = value?.trim()
    if (!candidate) {
        throw new Error('Missing "pdfPath" in request body')
    }
    if (!candidate.toLowerCase().endsWith('.pdf')) {
        throw new Error('"pdfPath" must point to a .pdf file')
    }

    return candidate
}

export function normalizeMaxPages(
    value: number | undefined,
): number | undefined {
    if (value == null) {
        return undefined
    }

    const normalized = Number(value)
    if (!Number.isInteger(normalized) || normalized <= 0) {
        throw new Error('"maxPages" must be a positive integer')
    }

    return normalized
}

export function normalizeDpi(value: number | undefined): number {
    if (value == null) {
        return DEFAULT_DPI
    }

    const normalized = Number(value)
    if (!Number.isFinite(normalized) || normalized <= 0) {
        throw new Error('"dpi" must be a positive number')
    }

    return normalized
}

export function buildStoragePrefix(input: {
    providedPrefix: string | undefined
    source: string
}): string {
    if (input.providedPrefix?.trim()) {
        return input.providedPrefix.trim().replace(/^\/+|\/+$/g, '')
    }

    const stem = basename(input.source, '.pdf').replace(/[^a-zA-Z0-9-_]/g, '-')
    const timestamp = Date.now()
    return `pdf-screenshots/${stem}-${timestamp}`
}

export async function resolvePdfSourceWithService(
    input: Pick<PdfScreenshotInput, 'pdfPath' | 'pdfBase64'>,
    sourceService: PdfSourceServiceInterface,
): Promise<{ source: string; bytes: Uint8Array }> {
    const pdfBase64 = input.pdfBase64?.trim()
    if (pdfBase64 != null && pdfBase64.length > 0) {
        const decoded = Uint8Array.from(atob(pdfBase64), (char) =>
            char.charCodeAt(0),
        )
        return { source: 'inline-base64.pdf', bytes: decoded }
    }

    const pdfPath = normalizePdfPath(input.pdfPath)
    const bytes = await sourceService.readFile(pdfPath)
    return { source: pdfPath, bytes }
}

export class PdfScreenshotLogic {
    constructor(
        private readonly storage: PdfScreenshotStorageInterface,
        private readonly sourceService: PdfSourceServiceInterface,
        private readonly renderService: PdfRenderServiceInterface,
    ) {}

    async execute(input: PdfScreenshotInput): Promise<PdfScreenshotOutput> {
        const pageNumbers = normalizePageNumbers(input.pageNumbers)
        const maxPages = normalizeMaxPages(input.maxPages)
        const dpi = normalizeDpi(input.dpi)
        const { source, bytes: pdfBytes } = await resolvePdfSourceWithService(
            input,
            this.sourceService,
        )
        const storagePrefix = buildStoragePrefix({
            providedPrefix: input.storagePrefix,
            source,
        })
        const document = this.renderService.openDocument(pdfBytes)
        const targetPages =
            pageNumbers ??
            Array.from({ length: document.pageCount }, (_, index) => index + 1)
        const selectedPages =
            maxPages == null ? targetPages : targetPages.slice(0, maxPages)

        if (selectedPages.length === 0) {
            throw new Error('No pages selected for screenshotting')
        }

        const scale = dpi / 72
        const uploads: PdfScreenshotUpload[] = []

        for (const pageNumber of selectedPages) {
            if (pageNumber > document.pageCount) {
                continue
            }

            const renderedPage = document.renderPage(pageNumber, scale)
            const storagePath = `${storagePrefix}/page-${String(pageNumber).padStart(4, '0')}.png`
            await this.storage.uploadScreenshot({
                bucket: SCREENSHOT_BUCKET,
                pageNumber,
                storagePath,
                imageBytes: renderedPage.bytes,
            })

            uploads.push({
                pageNumber,
                width: renderedPage.width,
                height: renderedPage.height,
                byteLength: renderedPage.bytes.byteLength,
                storagePath,
            })
        }

        if (uploads.length === 0) {
            throw new Error(
                'No screenshots were generated from the provided PDF',
            )
        }

        return {
            source,
            bucket: SCREENSHOT_BUCKET,
            storagePrefix,
            pagesProcessed: uploads.length,
            uploads,
        }
    }
}
