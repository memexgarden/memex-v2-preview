import { type RedditContentEntity } from './save-content-entity-shared'

import { hasRedditComments } from './has-reddit-comments'
import { hasRedditCoreMetadata } from './has-reddit-core-metadata'

export function hasHydratedRedditMetadata(
    entity: Partial<RedditContentEntity>,
): boolean {
    return hasRedditCoreMetadata(entity) && hasRedditComments(entity)
}
