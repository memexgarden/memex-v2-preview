import {
    REDDIT_ORIGIN,
    type RedditContentEntity,
} from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function resolveRedditUrl(
    entity: Partial<RedditContentEntity>,
    externalId: string,
): string {
    if (isNonEmptyString((entity as { url?: unknown }).url)) {
        return (entity as { url: string }).url
    }

    if (isNonEmptyString(entity.permalink)) {
        return new URL(entity.permalink, REDDIT_ORIGIN).toString()
    }

    const [type, subreddit, postId] = externalId.split(':')
    if (
        type === 'reddit' &&
        isNonEmptyString(subreddit) &&
        isNonEmptyString(postId)
    ) {
        return `${REDDIT_ORIGIN}/r/${subreddit}/comments/${postId}`
    }

    throw new Error(
        `Could not resolve Reddit URL for external id: ${externalId}`,
    )
}
