import { type FetchedPublicUrlContent } from './save-content-entity-shared'

import { hasPdfMagicBytes } from './has-pdf-magic-bytes'

export function isFetchedPdfContent(
    fetchedContent: FetchedPublicUrlContent,
    requestedUrl: string,
): boolean {
    const contentType = fetchedContent.contentType?.toLowerCase() ?? ''
    return (
        contentType.split(';')[0]?.trim() === 'application/pdf' ||
        hasPdfMagicBytes(fetchedContent.bytes) ||
        (!fetchedContent.html && requestedUrl.toLowerCase().endsWith('.pdf'))
    )
}
