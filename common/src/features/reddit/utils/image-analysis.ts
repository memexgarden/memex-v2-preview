import {
    extractRedditImageMediaEntries,
    extractRedditVideoMediaEntries,
} from './media'

function toNonEmptyString(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const normalized = value.trim()
    return normalized.length > 0 ? normalized : null
}

function splitTextIntoParagraphs(value: string): string[] {
    const normalized = value.replace(/\r\n/g, '\n').trim()
    if (!normalized) {
        return []
    }

    const paragraphs = normalized
        .split(/\n\s*\n+/)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph.length > 0)

    return paragraphs.length > 0 ? paragraphs : [normalized]
}

export function extractRedditImageAnalysisDescriptions(
    media: unknown,
): string[] {
    return [
        ...extractRedditImageMediaEntries(media),
        ...extractRedditVideoMediaEntries(media)
            .map((entry) => entry.thumbnail)
            .filter(
                (entry): entry is NonNullable<typeof entry> => entry != null,
            ),
    ]
        .map((entry) => toNonEmptyString(entry.description))
        .filter((description): description is string => description != null)
}

export function extractRedditImageAnalysisParagraphs(media: unknown): string[] {
    const descriptions = extractRedditImageAnalysisDescriptions(media)
    const seen = new Set<string>()
    const paragraphs: string[] = []

    for (const description of descriptions) {
        for (const paragraph of splitTextIntoParagraphs(description)) {
            if (!seen.has(paragraph)) {
                seen.add(paragraph)
                paragraphs.push(paragraph)
            }
        }
    }

    return paragraphs
}
