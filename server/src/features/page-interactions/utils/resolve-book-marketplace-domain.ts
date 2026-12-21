import { type BookContentEntity } from './save-content-entity-shared'

export function resolveBookMarketplaceDomain(
    entity: Partial<BookContentEntity>,
): string | null {
    return entity.kindle?.marketplace_domain?.trim() || null
}
