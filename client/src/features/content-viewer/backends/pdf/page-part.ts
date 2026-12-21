import type { PdfDocumentObject, PdfEngine } from '@embedpdf/models'
import type { ReaderDocumentPagePart } from '@/features/in-page-ui/phone-shell/types'

export interface PdfDocumentPagePartDeps {
    getEngine(): PdfEngine | null
    getActiveDocument(): PdfDocumentObject | null
    anchorAndScrollToSelector(contentId: string): Promise<void>
}

export function createPdfDocumentPagePart(
    deps: PdfDocumentPagePartDeps,
): ReaderDocumentPagePart {
    return {
        extractPageContent: async () => {
            const engine = deps.getEngine()
            const pdfDocument = deps.getActiveDocument()
            if (!engine || !pdfDocument) {
                throw new Error('PDF document is not ready for text extraction')
            }

            const pageIndexes = pdfDocument.pages.map((page) => page.index)
            if (pageIndexes.length === 0) {
                return { text: '' }
            }

            const text = await engine
                .extractText(pdfDocument, pageIndexes)
                .toPromise()
            return { text }
        },
        anchorAndScrollToSelector: async ({ contentId }) => {
            await deps.anchorAndScrollToSelector(contentId)
        },
    }
}
