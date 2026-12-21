import {
    normalizePdfPublishedAt,
    type PdfContentEntity,
} from './save-content-entity-shared'

import { getPreferredNumber } from './get-preferred-number'
import { toMetadataObject } from './to-metadata-object'

export function getPdfMetadataPublishedAt(
    entity: Partial<PdfContentEntity>,
): number | undefined {
    const metadata = toMetadataObject(entity)
    const pdfFileMetadata = toMetadataObject(metadata.pdf_file_metadata)

    return getPreferredNumber(
        entity.published_at,
        normalizePdfPublishedAt(metadata.published_at),
        normalizePdfPublishedAt(pdfFileMetadata.Date),
        normalizePdfPublishedAt(pdfFileMetadata['dc:date']),
        normalizePdfPublishedAt(pdfFileMetadata.CreationDate),
        normalizePdfPublishedAt(pdfFileMetadata.ModDate),
    )
}
