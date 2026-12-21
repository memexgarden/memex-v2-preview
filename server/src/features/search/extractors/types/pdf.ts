import { extractScalarFields } from '../shared/scalar'

export function extractPdfFtsText(row: Record<string, unknown>): string {
    return extractScalarFields(row, ['title', 'keywords', 'author'])
}

export function extractPdfEmbedText(row: Record<string, unknown>): string {
    return extractScalarFields(row, ['title'])
}
