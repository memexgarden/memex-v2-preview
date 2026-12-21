import { mapDeterministicContentUuid } from './deterministic-content-uuid'

export function buildPdfImageIdentity(params: {
    pdfContentEntityId: string
    pageNumber: number
    imageIndex: number
}): string {
    const pdfContentEntityId = params.pdfContentEntityId?.trim()
    if (!pdfContentEntityId) {
        throw new Error(
            'pdfContentEntityId is required for PDF image ID mapping',
        )
    }
    if (!Number.isInteger(params.pageNumber) || params.pageNumber < 1) {
        throw new Error(
            'pageNumber must be a positive integer for PDF image ID mapping',
        )
    }
    if (!Number.isInteger(params.imageIndex) || params.imageIndex < 1) {
        throw new Error(
            'imageIndex must be a positive integer for PDF image ID mapping',
        )
    }

    return `${pdfContentEntityId}:${params.pageNumber}:${params.imageIndex}`
}

export function mapPdfImageSelectorContentIdDeterministicSync(params: {
    pdfContentEntityId: string
    pageNumber: number
    imageIndex: number
}): string {
    return mapDeterministicContentUuid(buildPdfImageIdentity(params))
}
