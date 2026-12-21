import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'

export function extractTwitterProfileFtsText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_name),
        toTrimmedString(row.author_handle),
    ])
}

export function extractTwitterProfileEmbedText(
    row: Record<string, unknown>,
): string {
    return toTrimmedString(row.description)
}

export function extractTwitterProfileEmbeddingTexts(
    row: Record<string, unknown>,
): { nameText: string; descriptionText: string } {
    return {
        nameText: toTrimmedString(row.author_name),
        descriptionText: toTrimmedString(row.description),
    }
}

export function extractTwitterProfileImageDescriptions(
    row: Record<string, unknown>,
): Array<{ text: string; mediaIndex: number }> {
    if (!Array.isArray(row.media)) {
        return []
    }

    return row.media.flatMap((entry, mediaIndex) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            return []
        }

        const description = toTrimmedString(
            (entry as { description?: unknown }).description,
        )

        return description.length > 0 ? [{ text: description, mediaIndex }] : []
    })
}
