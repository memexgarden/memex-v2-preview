import { type BookContentEntity } from './save-content-entity-shared'

export function resolveBookKindleId(
    entity: Partial<BookContentEntity>,
): string | null {
    return (
        entity.kindle?.asin?.trim() ||
        entity.kindle?.kindle_book_id?.trim() ||
        null
    )
}
