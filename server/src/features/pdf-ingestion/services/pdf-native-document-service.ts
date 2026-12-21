import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { extractImages, getDocumentProxy } from 'unpdf'
import type {
    PdfNativeDocument,
    PdfFileMetadata,
    PdfRenderedCover,
    PdfExtractedImage,
    PdfPositionCandidates,
} from '../types'
import {
    PDF_RENDER_DPI,
    PDF_COVER_MAX_TOP_OFFSET_RATIO,
    MAX_EXTRACTED_RASTER_IMAGES_PER_PAGE,
    shouldKeepExtractedRasterImage,
    encodeRawImageToPng,
    rectToArray,
    matrixToArray,
    buildPdfCoverTopCrop,
    detectPdfCoverContentTopOffset,
} from '../utils'

export interface PdfNativeDocumentServiceInterface {
    openDocument(sourceBytes: Uint8Array): Promise<PdfNativeDocument>
}

export class PdfNativeDocumentService implements PdfNativeDocumentServiceInterface {
    constructor(private readonly logger: LoggerServiceInterface) {}

    private extractPdfPageImagePositionCandidates(
        page: import('mupdf').Page,
    ): PdfPositionCandidates {
        const pageBounds = rectToArray(page.getBounds())
        const imageBlocks: PdfPositionCandidates['imageBlocks'] = []
        const vectors: PdfPositionCandidates['vectors'] = []
        let structuredText: import('mupdf').StructuredText | undefined

        try {
            structuredText = page.toStructuredText('')
            structuredText.walk({
                onImageBlock: (bbox, transform, image) => {
                    try {
                        const imageDimensions = {
                            width: image.getWidth(),
                            height: image.getHeight(),
                        }
                        imageBlocks.push({
                            index: imageBlocks.length + 1,
                            bbox: rectToArray(bbox),
                            transform: matrixToArray(transform),
                            image_dimensions: imageDimensions,
                        })
                    } finally {
                        image.destroy()
                    }
                },
                onVector: (bbox, flags: number, color) => {
                    const vectorBbox = rectToArray(bbox)
                    if (!vectorBbox) {
                        return
                    }
                    vectors.push({
                        bbox: vectorBbox,
                        flags,
                        color: Array.isArray(color) ? color : undefined,
                    })
                },
            })
        } catch (error) {
            this.logger.warn(
                '[pdf-ingestion-runner] Failed to extract MuPDF image positions',
                { error },
            )
        } finally {
            structuredText?.destroy()
        }

        return {
            pageBounds,
            imageBlocks,
            vectors,
        }
    }

    private renderPdfFirstPageCoverPng({
        mupdf,
        mupdfDocument,
    }: {
        mupdf: typeof import('mupdf')
        mupdfDocument: import('mupdf').Document
    }): PdfRenderedCover {
        const page = mupdfDocument.loadPage(0)
        let pixmap
        try {
            pixmap = page.toPixmap(
                mupdf.Matrix.scale(PDF_RENDER_DPI / 72, PDF_RENDER_DPI / 72),
                mupdf.ColorSpace.DeviceRGB,
            )
            return this.renderPdfCoverPngFromPixmap(pixmap)
        } finally {
            pixmap?.destroy()
            page.destroy()
        }
    }

    private renderPdfCoverPngFromPixmap(
        pixmap: import('mupdf').Pixmap,
    ): PdfRenderedCover {
        const width = pixmap.getWidth()
        const height = pixmap.getHeight()
        const topOffset = detectPdfCoverContentTopOffset({
            width,
            height,
            stride: pixmap.getStride(),
            components: pixmap.getNumberOfComponents(),
            pixels: pixmap.getPixels(),
        })
        const crop = buildPdfCoverTopCrop({
            width,
            height,
            topOffset,
        })
        const maxTopOffset = Math.floor(
            crop.height * PDF_COVER_MAX_TOP_OFFSET_RATIO,
        )
        const boundedCrop =
            crop.y > maxTopOffset
                ? buildPdfCoverTopCrop({
                      width,
                      height,
                      topOffset: maxTopOffset,
                  })
                : crop
        const coverPixmap = pixmap.warp(
            boundedCrop.points,
            boundedCrop.width,
            boundedCrop.height,
        )
        try {
            return {
                png: new Uint8Array(coverPixmap.asPNG()),
                width: coverPixmap.getWidth(),
                height: coverPixmap.getHeight(),
                crop: boundedCrop,
            }
        } finally {
            coverPixmap.destroy()
        }
    }

    async openDocument(sourceBytes: Uint8Array): Promise<PdfNativeDocument> {
        const mupdf = await import('mupdf')
        const mupdfDocument = mupdf.Document.openDocument(
            new Uint8Array(sourceBytes),
        )
        let pdfProxy: Awaited<ReturnType<typeof getDocumentProxy>> | undefined
        let destroyPromise: Promise<void> | undefined
        const destroy = (): Promise<void> => {
            destroyPromise ??= (async () => {
                try {
                    await pdfProxy?.destroy()
                } finally {
                    mupdfDocument.destroy()
                }
            })()
            return destroyPromise
        }
        try {
            this.installPromiseTryPolyfill()
            pdfProxy = await getDocumentProxy(new Uint8Array(sourceBytes))
            const totalPages = mupdfDocument.countPages()
            return {
                totalPages,
                fileMetadata: this.getFileMetadata(mupdfDocument),
                renderCover: () =>
                    this.renderPdfFirstPageCoverPng({ mupdf, mupdfDocument }),
                renderPage: ({ pageNumber, includeExtractedImages }) => {
                    const page = mupdfDocument.loadPage(pageNumber - 1)
                    let png: Uint8Array
                    let cover: PdfRenderedCover | undefined
                    let positionCandidates: PdfPositionCandidates | undefined
                    try {
                        const pixmap = page.toPixmap(
                            mupdf.Matrix.scale(
                                PDF_RENDER_DPI / 72,
                                PDF_RENDER_DPI / 72,
                            ),
                            mupdf.ColorSpace.DeviceRGB,
                        )
                        try {
                            png = new Uint8Array(pixmap.asPNG())
                            if (pageNumber === 1)
                                cover = this.renderPdfCoverPngFromPixmap(pixmap)
                        } finally {
                            pixmap.destroy()
                        }
                        if (includeExtractedImages) {
                            positionCandidates =
                                this.extractPdfPageImagePositionCandidates(page)
                        }
                    } finally {
                        page.destroy()
                    }
                    return { png, cover, positionCandidates }
                },
                extractPageImages: async (pageNumber) => {
                    const images: PdfExtractedImage[] = []
                    const rawImages = await extractImages(pdfProxy!, pageNumber)
                    const filteredImages = rawImages
                        .filter(shouldKeepExtractedRasterImage)
                        .slice(0, MAX_EXTRACTED_RASTER_IMAGES_PER_PAGE)
                    for (const image of filteredImages) {
                        const imagePng = await encodeRawImageToPng(image)
                        images.push({
                            image: {
                                key: image.key,
                                width: image.width,
                                height: image.height,
                                channels: image.channels,
                            },
                            imagePng,
                        })
                    }
                    return images
                },
                destroy,
            }
        } catch (error) {
            await destroy()
            throw error
        }
    }

    private getFileMetadata(
        document: import('mupdf').Document,
    ): PdfFileMetadata {
        const metadata: PdfFileMetadata = {}
        try {
            for (const key of [
                'Title',
                'Author',
                'Subject',
                'Keywords',
                'Creator',
                'Producer',
                'CreationDate',
                'ModDate',
            ] as const) {
                const value = document.getMetaData('info:' + key)
                if (typeof value === 'string') metadata[key] = value
            }
            return metadata
        } catch {
            return {}
        }
    }

    private installPromiseTryPolyfill(): void {
        if (typeof Promise.try === 'function') return
        Promise.try = <T, Args extends unknown[]>(
            callback: (...args: Args) => T | PromiseLike<T>,
            ...args: Args
        ): Promise<Awaited<T>> =>
            new Promise<Awaited<T>>((resolve) => {
                resolve(callback(...args) as Awaited<T>)
            })
    }
}
