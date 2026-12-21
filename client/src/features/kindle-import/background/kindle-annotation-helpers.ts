import type {
    KindleImportAnnotation,
    KindleImportBook,
} from '@app/common/features/books/kindle-import'
import {
    normalizeBookIsbns,
    normalizeKindleBookId,
} from '@app/common/features/books/identity'
import type { JSONContent } from '@app/common/types/tiptap-json-content'

export function getBookKindleId(book: KindleImportBook): string | null {
    return book.asin?.trim() || book.kindleBookId?.trim() || null
}

export function getKindleBookIsbnValues(book: KindleImportBook): string[] {
    return [
        ...(book.isbns ?? []),
        ...(book.isbn_13 ?? []),
        ...(book.isbn_10 ?? []),
    ].filter((value): value is string => typeof value === 'string')
}

function paragraphFromText(text: string): JSONContent {
    return text
        ? {
              type: 'paragraph',
              content: [{ type: 'text', text }],
          }
        : {
              type: 'paragraph',
          }
}

function stripKindleAnnotationMetadataText(value: string): string {
    return value
        .replace(/\r\n/g, '\n')
        .split('\n')
        .filter((line) => !looksLikeKindleAnnotationMetadata(line))
        .join('\n')
        .replace(
            /\s+(?:note|highlight)\s*\|\s*(?:(?:page|p[aá]gina|location|local)\s*:?\s*[\d,.]+\s*(?:\|\s*)?)+$/i,
            '',
        )
        .trim()
}

export function normalizeKindleAnnotationText(
    value?: string | null,
): string | undefined {
    const stripped = stripKindleAnnotationMetadataText(value ?? '')
    return stripped.length > 0 ? stripped : undefined
}

export function normalizeKindleNoteText(
    value?: string | null,
): string | undefined {
    const note = normalizeKindleAnnotationText(value)?.replace(
        /^note\s*:\s*/i,
        '',
    )
    return note && note.length > 0 ? note : undefined
}

function looksLikeKindleAnnotationMetadata(value: string): boolean {
    return /^(?:note|highlight)\s*\|\s*(?:(?:page|p[aá]gina|location|local)\s*:?\s*[\d,.]+\s*(?:\|\s*)?)+$/i.test(
        value.trim(),
    )
}

function buildAnnotationFallbackText(
    annotation: KindleImportAnnotation,
): string {
    return [
        normalizeKindleAnnotationText(annotation.text),
        normalizeKindleNoteText(annotation.note),
    ]
        .filter((value): value is string => Boolean(value))
        .join('\n\n')
}

export function buildKindleAnnotationDoc(params: {
    annotation: KindleImportAnnotation
    selectorId: string
}): JSONContent {
    const note = normalizeKindleNoteText(params.annotation.note)
    const content: JSONContent[] = [
        {
            type: 'memex-reference',
            attrs: {
                contentId: params.selectorId,
            },
        },
    ]
    if (note) {
        content.push(
            ...note.split(/\r\n|\n|\r/).map((line) => paragraphFromText(line)),
        )
    }
    return {
        type: 'doc',
        content,
    }
}

function buildAnnotationIdentity(params: {
    annotation: KindleImportAnnotation
    book?: KindleImportBook
}): string {
    const isbn = params.book
        ? normalizeBookIsbns(getKindleBookIsbnValues(params.book))[0]
        : undefined
    if (isbn) {
        return isbn
    }
    const bookKindleId = params.book ? getBookKindleId(params.book) : null
    const kindleId =
        params.annotation.bookAsin?.trim() ||
        params.annotation.kindleBookId?.trim() ||
        bookKindleId ||
        'unknown-book'
    return normalizeKindleBookId(kindleId)
}

function buildAnnotationLocalId(annotation: KindleImportAnnotation): string {
    const localId =
        annotation.highlightId?.trim() ||
        annotation.location?.trim() ||
        annotation.page?.trim() ||
        buildAnnotationFallbackText(annotation).slice(0, 120)
    return localId
}

export function buildAnnotationDeterministicIdInput(params: {
    annotation: KindleImportAnnotation
    book?: KindleImportBook
}): string {
    return `${buildAnnotationIdentity(params)}:${buildAnnotationLocalId(
        params.annotation,
    )}`
}

export function buildAnnotationExternalId(params: {
    annotation: KindleImportAnnotation
    book?: KindleImportBook
}): string {
    return `kindle-annotation:${buildAnnotationDeterministicIdInput(params)}`
}

export function isKindleReauthMessage(message: string): boolean {
    return /\b(reauth|login|logged out|sign in|session|authorized|unauthorized)\b/i.test(
        message,
    )
}

export function isKindleReauthError(error: unknown): boolean {
    return error instanceof Error && isKindleReauthMessage(error.message)
}

export function mapKindleColor(color: string | undefined): number | undefined {
    switch (color?.trim().toLowerCase()) {
        case 'yellow':
            return 1
        case 'green':
            return 2
        case 'blue':
            return 3
        case 'pink':
        case 'red':
            return 4
        default:
            return undefined
    }
}
