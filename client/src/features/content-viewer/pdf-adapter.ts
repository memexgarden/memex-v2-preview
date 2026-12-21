import type { PdfContentEntity } from '@app/common/features/page-interactions/types'
import type { ViewerAdapter, ViewerDocumentResolution } from './types'
import { pdfViewerBackend } from './backends/pdf'
import type {
    PdfViewerDocument,
    PdfViewerPageInteractions,
    PdfViewerResolveParams,
    PdfViewerServices,
} from './backends/pdf/resolve'

export class PdfViewerAdapter implements ViewerAdapter<
    PdfContentEntity,
    PdfViewerDocument,
    PdfViewerPageInteractions,
    PdfViewerServices
> {
    key = pdfViewerBackend.key
    supportedContentTypes = pdfViewerBackend.supportedContentTypes
    capabilities = pdfViewerBackend.capabilities
    isFallback = pdfViewerBackend.isFallback

    matches = pdfViewerBackend.matches

    async resolveDocument(
        params: PdfViewerResolveParams,
    ): Promise<ViewerDocumentResolution<PdfContentEntity, PdfViewerDocument>> {
        return pdfViewerBackend.resolveDocument(params)
    }

    DocumentRenderer = pdfViewerBackend.DocumentRenderer
}

export { resolvePdfViewerDocument } from './backends/pdf'
