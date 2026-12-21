import {
    normalizeBookIsbns,
    resolveBookIdentity,
    type BookContentEntity,
} from './save-content-entity-shared'

import { getIncomingBookIsbns } from './get-incoming-book-isbns'
import { resolveBookKindleId } from './resolve-book-kindle-id'
import { resolveBookMarketplaceDomain } from './resolve-book-marketplace-domain'

export function normalizeBookEntityForSave(
    entity: Partial<BookContentEntity>,
): Partial<BookContentEntity> {
    const identity = resolveBookIdentity({
        isbns: getIncomingBookIsbns(entity),
        marketplaceDomain: resolveBookMarketplaceDomain(entity),
        kindleId: resolveBookKindleId(entity),
    })
    const isbn13Values = normalizeBookIsbns(getIncomingBookIsbns(entity))

    return {
        ...entity,
        type: 'book',
        external_id: identity.externalId,
        source_identity:
            entity.source_identity ??
            (identity.kind === 'isbn' ? 'isbn' : 'kindle'),
        ...(isbn13Values.length > 0 ? { isbn_13: isbn13Values } : {}),
        kindle: {
            ...(entity.kindle ?? {}),
            ...(identity.kind === 'kindle'
                ? {
                      marketplace_domain: identity.marketplaceDomain,
                      kindle_book_id:
                          entity.kindle?.kindle_book_id ?? identity.kindleId,
                  }
                : {}),
        },
    }
}
