import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'

export function extractSubredditFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.subreddit_name),
        toTrimmedString(row.description),
    ])
}

export function extractSubredditEmbedText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
    ])
}

export function extractSubredditEmbeddingTexts(row: Record<string, unknown>): {
    nameText: string
    descriptionText: string
} {
    return {
        nameText: joinNonEmptyParts([
            toTrimmedString(row.title),
            toTrimmedString(row.subreddit_name),
        ]),
        descriptionText: toTrimmedString(row.description),
    }
}
