import { extractScalarFields } from '../shared/scalar'

export function extractTranscribedMediaFtsText(
    row: Record<string, unknown>,
): string {
    return extractScalarFields(row, ['description', 'source_title'])
}

export function extractTranscribedMediaEmbedText(
    row: Record<string, unknown>,
): string {
    return extractScalarFields(row, ['description'])
}
