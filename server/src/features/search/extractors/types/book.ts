import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'

function joinStringList(value: unknown): string {
    return Array.isArray(value)
        ? value
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean)
              .join(', ')
        : ''
}

function getNestedString(
    row: Record<string, unknown>,
    objectKey: string,
    nestedKey: string,
): string {
    const objectValue = row[objectKey]
    if (
        !objectValue ||
        typeof objectValue !== 'object' ||
        Array.isArray(objectValue)
    ) {
        return ''
    }

    return toTrimmedString((objectValue as Record<string, unknown>)[nestedKey])
}

function getPublishedYear(row: Record<string, unknown>): string {
    return typeof row.published_at === 'number' &&
        Number.isFinite(row.published_at)
        ? String(new Date(row.published_at).getUTCFullYear())
        : ''
}

export function extractBookFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.subtitle),
        joinStringList(row.authors),
        joinStringList(row.narrators),
        toTrimmedString(row.publisher),
        getPublishedYear(row),
        toTrimmedString(row.external_id),
        joinStringList(row.isbn_13),
        joinStringList(row.isbn_10),
        getNestedString(row, 'kindle', 'asin'),
        getNestedString(row, 'kindle', 'kindle_book_id'),
        getNestedString(row, 'kindle', 'marketplace_domain'),
        joinStringList(row.categories),
        toTrimmedString(row.language),
        toTrimmedString(row.description),
    ])
}

export function extractBookEmbedText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.subtitle),
        joinStringList(row.authors),
        joinStringList(row.narrators),
        joinStringList(row.categories),
        toTrimmedString(row.description),
    ])
}

export function extractBookTitleAuthorText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.subtitle),
        joinStringList(row.authors),
        joinStringList(row.narrators),
    ])
}

export function extractBookDescriptionText(
    row: Record<string, unknown>,
): string {
    return toTrimmedString(row.description)
}

export function extractBookMetadataText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.publisher),
        getPublishedYear(row),
        typeof row.page_count === 'number' ? String(row.page_count) : '',
        joinStringList(row.categories),
        toTrimmedString(row.language),
        joinStringList(row.isbn_13),
        joinStringList(row.isbn_10),
        toTrimmedString(row.external_id),
    ])
}

export function extractBookKindleText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        getNestedString(row, 'kindle', 'asin'),
        getNestedString(row, 'kindle', 'kindle_book_id'),
        getNestedString(row, 'kindle', 'marketplace_domain'),
        getNestedString(row, 'kindle', 'reading_progress'),
    ])
}
