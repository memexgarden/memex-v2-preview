import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'

export function extractLinkedInProfileFtsText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_name),
        toTrimmedString(row.author_handle),
        toTrimmedString(row.title),
        toTrimmedString(row.description),
    ])
}

export function extractLinkedInProfileEmbedText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
    ])
}

export function extractLinkedInProfileEmbeddingTexts(
    row: Record<string, unknown>,
): { nameText: string; descriptionText: string } {
    return {
        nameText:
            toTrimmedString(row.author_name) || toTrimmedString(row.title),
        descriptionText: toTrimmedString(row.description),
    }
}
