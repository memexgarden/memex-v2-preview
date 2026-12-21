import { type BookContentEntity } from './save-content-entity-shared'

export function getIncomingBookIsbns(
    entity: Partial<BookContentEntity>,
): string[] {
    return [
        ...(Array.isArray(entity.isbn_13) ? entity.isbn_13 : []),
        ...(Array.isArray(entity.isbn_10) ? entity.isbn_10 : []),
    ].filter((value): value is string => typeof value === 'string')
}
