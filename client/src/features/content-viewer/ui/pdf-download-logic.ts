import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { BrowserFileServiceInterface } from '@/services/browser-file'
import {
    decodePdfSourceFileName,
    type PdfViewerDocument,
} from '../backends/pdf/resolve'

export interface PdfDownloadLogicDependencies {
    browserFileService: BrowserFileServiceInterface
    scheduleTimeout: (callback: () => void, delayMs: number) => void
}

export interface OriginalPdfDownloadParams {
    document: PdfViewerDocument
    entity: ContentEntity | null | undefined
    sourceUrl: string | null | undefined
}

function getDocumentTitle(
    entity: ContentEntity | null | undefined,
): string | undefined {
    if (!entity || !('title' in entity)) {
        return undefined
    }

    const title =
        typeof entity.title === 'string' ? entity.title.trim() : undefined
    return title || undefined
}

function getPdfDownloadFilename(params: {
    entity: ContentEntity | null | undefined
    sourceUrl: string | null | undefined
}): string {
    const rawFilename =
        getDocumentTitle(params.entity) ||
        (params.sourceUrl &&
            decodePdfSourceFileName(params.sourceUrl.split(/[?#]/, 1)[0])) ||
        'document'
    const sanitizedFilename = rawFilename
        .replace(/\.pdf$/i, '')
        .replace(/[<>:"/\\|?*]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    return `${sanitizedFilename || 'document'}.pdf`
}

function createPdfBlob(bytes: Uint8Array): Blob {
    const arrayBuffer = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(arrayBuffer).set(bytes)
    return new Blob([arrayBuffer], { type: 'application/pdf' })
}

export class PdfDownloadLogic {
    constructor(private readonly dependencies: PdfDownloadLogicDependencies) {}

    async downloadOriginalPdf(
        params: OriginalPdfDownloadParams,
    ): Promise<void> {
        const filename = getPdfDownloadFilename(params)
        const pdfBytes = await params.document.getBytes()
        const objectUrl = this.dependencies.browserFileService.createObjectUrl(
            createPdfBlob(pdfBytes),
        )

        try {
            this.dependencies.browserFileService.triggerDownload({
                objectUrl,
                filename,
            })
        } finally {
            this.dependencies.scheduleTimeout(
                () =>
                    this.dependencies.browserFileService.revokeObjectUrl(
                        objectUrl,
                    ),
                0,
            )
        }
    }
}
