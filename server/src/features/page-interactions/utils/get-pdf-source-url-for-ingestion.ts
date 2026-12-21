import { type PdfContentEntity } from './save-content-entity-shared'

import { getPreferredString } from './get-preferred-string'

export function getPdfSourceUrlForIngestion(
    entity: Partial<PdfContentEntity>,
): string | null {
    const preferredUrl = getPreferredString(entity.url)
    if (preferredUrl) {
        return preferredUrl
    }

    return Array.isArray(entity.source_urls)
        ? (entity.source_urls.find((url) => getPreferredString(url)) ?? null)
        : null
}
