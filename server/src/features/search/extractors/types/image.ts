import { extractScalarFields } from '../shared/scalar'

export function extractImageFtsText(row: Record<string, unknown>): string {
    return extractScalarFields(row, ['description', 'source_title', 'title'])
}

export function extractImageEmbedText(row: Record<string, unknown>): string {
    return extractScalarFields(row, ['description'])
}
