import {
    type ContentEntity,
    type RedditContentEntity,
} from './save-content-entity-shared'

import { hasHydratedRedditMetadata } from './has-hydrated-reddit-metadata'

export function shouldRefreshRedditMetadata(
    entity: ContentEntity | null,
): entity is RedditContentEntity {
    return entity?.type === 'reddit' && !hasHydratedRedditMetadata(entity)
}
