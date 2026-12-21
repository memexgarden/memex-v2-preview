import {
    buildBookIdentityAliasKeys,
    type BookContentEntity,
} from './save-content-entity-shared'

import { getIncomingBookIsbns } from './get-incoming-book-isbns'
import { resolveBookKindleId } from './resolve-book-kindle-id'
import { resolveBookMarketplaceDomain } from './resolve-book-marketplace-domain'

export function getBookAliasKeys(entity: Partial<BookContentEntity>): string[] {
    return buildBookIdentityAliasKeys({
        isbns: getIncomingBookIsbns(entity),
        marketplaceDomain: resolveBookMarketplaceDomain(entity),
        kindleId: resolveBookKindleId(entity),
    })
}
