import * as mupdf from 'npm:mupdf@1.27.0'
import type { RenderedPdfPage } from './types.ts'

export interface PdfSourceServiceInterface {
    readFile(path: string): Promise<Uint8Array>
}

export class PdfSourceService implements PdfSourceServiceInterface {
    constructor(
        private readonly readFileFromPlatform: (
            path: string,
        ) => Promise<Uint8Array>,
    ) {}

    readFile(path: string): Promise<Uint8Array> {
        return this.readFileFromPlatform(path)
    }
}

export interface PdfDocumentInterface {
    readonly pageCount: number
    renderPage(pageNumber: number, scale: number): RenderedPdfPage
}

export interface PdfRenderServiceInterface {
    openDocument(bytes: Uint8Array): PdfDocumentInterface
}

export class MupdfService implements PdfRenderServiceInterface {
    openDocument(bytes: Uint8Array): PdfDocumentInterface {
        const document = mupdf.Document.openDocument(bytes)

        return {
            pageCount: document.countPages(),
            renderPage: (pageNumber, scale) => {
                const page = document.loadPage(pageNumber - 1)
                const pixmap = page.toPixmap(
                    mupdf.Matrix.scale(scale, scale),
                    mupdf.ColorSpace.DeviceRGB,
                )

                return {
                    bytes: new Uint8Array(pixmap.asPNG()),
                    width: pixmap.getWidth(),
                    height: pixmap.getHeight(),
                }
            },
        }
    }
}
