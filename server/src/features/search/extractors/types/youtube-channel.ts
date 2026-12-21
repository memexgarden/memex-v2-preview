import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'

export function extractYoutubeChannelFtsText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
    ])
}

export function extractYoutubeChannelEmbedText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
    ])
}

export function extractYoutubeChannelEmbeddingTexts(
    row: Record<string, unknown>,
): { titleText: string; descriptionText: string } {
    return {
        titleText: toTrimmedString(row.title),
        descriptionText: toTrimmedString(row.description),
    }
}
