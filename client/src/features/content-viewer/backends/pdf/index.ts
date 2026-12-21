import type { PdfContentEntity } from '@app/common/features/page-interactions/types'
import type { ViewerBackend } from '../../types'
import { PdfDocumentRenderer } from './ui/renderer'
import {
    type PdfViewerDocument,
    type PdfViewerPageInteractions,
    type PdfViewerServices,
    resolvePdfViewerDocument,
} from './resolve'

export const pdfViewerBackend: ViewerBackend<
    PdfContentEntity,
    PdfViewerDocument,
    PdfViewerPageInteractions,
    PdfViewerServices
> = {
    key: 'pdf',
    supportedContentTypes: ['pdf'],
    capabilities: {
        textHighlights: true,
        areaHighlights: false,
    },
    matches: ({ contentType, contentEntity }) =>
        contentType === 'pdf' || contentEntity?.type === 'pdf',
    resolveDocument: resolvePdfViewerDocument,
    DocumentRenderer: PdfDocumentRenderer,
}

export { PdfDocumentRenderer } from './ui/renderer'
export { resolvePdfViewerDocument, type PdfViewerDocument } from './resolve'
export {
    createPdfDocumentPagePart,
    type PdfDocumentPagePartDeps,
} from './page-part'
export {
    PDF_EDIT_SHAPE_TOOLS,
    PDF_EDIT_TEXT_TOOLS,
    PDF_NAVIGATE_TOOL,
    PdfToolsSheet,
    type PdfEditToolConfig,
    type PdfToolsSheetColorOption,
    type PdfToolsSheetProps,
} from './tools-sheet'
