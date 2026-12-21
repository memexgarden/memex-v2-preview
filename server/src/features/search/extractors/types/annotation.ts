import { extractAnnotationCompiledText } from '../shared/annotation'

export function extractAnnotationFtsText(row: Record<string, unknown>): string {
    return extractAnnotationCompiledText(row)
}

export function extractAnnotationEmbedText(
    row: Record<string, unknown>,
): string {
    return extractAnnotationCompiledText(row)
}
