import {
    anchor as anchorPdf,
    describe as describePdf,
} from '@/features/annotations/anchoring/pdf'
import { getCurrentPDFViewerApplication } from '@/features/annotations/anchoring/pdf-viewer-context'
import type { ViewerAnnotationIntegration } from '../../annotation-integration'

export const pdfViewerAnnotationIntegration: ViewerAnnotationIntegration = {
    viewerKey: 'pdf',
    anchor: async ({ selectors }) => anchorPdf(selectors),
    describe: async ({ range }) => describePdf(range),
    resolvePdfPageView: ({ pageIndex }) =>
        getCurrentPDFViewerApplication()?.pdfViewer.getPageView(pageIndex) ??
        null,
}
