import {
    type ContentEntity,
    type SubredditContentEntity,
} from './save-content-entity-shared'

import { hasSubredditCoreMetadata } from './has-subreddit-core-metadata'

export function shouldRefreshSubredditMetadata(
    entity: ContentEntity | null,
): entity is SubredditContentEntity {
    return entity?.type === 'subreddit' && !hasSubredditCoreMetadata(entity)
}
