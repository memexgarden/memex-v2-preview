import {
    type PdfContentEntity,
    type SaveContentInput,
} from './save-content-entity-shared'

import { getPdfSourceUrlForIngestion } from './get-pdf-source-url-for-ingestion'

export function assertPdfSourceAvailableForNewSave(params: {
    entity: Partial<PdfContentEntity>
    pdfSource?: SaveContentInput['pdfSource']
    pdfSourceStorage?: SaveContentInput['pdfSourceStorage']
}): void {
    if (params.pdfSource || params.pdfSourceStorage) {
        return
    }

    const sourceUrl = getPdfSourceUrlForIngestion(params.entity)
    if (!sourceUrl) {
        throw new Error('PDF saves require a source URL or PDF source bytes')
    }

    let parsedUrl: URL
    try {
        parsedUrl = new URL(sourceUrl)
    } catch {
        throw new Error(
            'PDF saves require a valid source URL or PDF source bytes',
        )
    }

    if (parsedUrl.protocol === 'file:') {
        throw new Error('Local PDF saves require PDF source bytes')
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new Error(
            'PDF URL saves require an HTTP(S) source URL or PDF source bytes',
        )
    }
}
