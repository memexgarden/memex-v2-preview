import type { PDFViewerApplication } from '../types/pdfjs'

let currentPDFViewerApplication: PDFViewerApplication | null = null

export function registerPDFViewerApplication(
    application: PDFViewerApplication,
): void {
    currentPDFViewerApplication = application
}

export function unregisterPDFViewerApplication(
    application: PDFViewerApplication,
): void {
    if (currentPDFViewerApplication === application) {
        currentPDFViewerApplication = null
    }
}

export function getCurrentPDFViewerApplication(): PDFViewerApplication | null {
    return currentPDFViewerApplication
}
