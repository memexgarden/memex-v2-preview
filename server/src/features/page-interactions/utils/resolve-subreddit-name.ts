import { type SubredditContentEntity } from './save-content-entity-shared'

import { getPreferredString } from './get-preferred-string'
import { isNonEmptyString } from './is-non-empty-string'

export function resolveSubredditName(params: {
    entity: Partial<SubredditContentEntity>
    externalId: string
}): string {
    const preferredName = getPreferredString(
        params.entity.subreddit_name,
        params.entity.title,
    )
    if (preferredName) {
        return preferredName.replace(/^r\//i, '')
    }

    const [type, subredditName] = params.externalId.split(':')
    if (type === 'subreddit' && isNonEmptyString(subredditName)) {
        return subredditName
    }

    throw new Error(
        `Could not resolve subreddit name for external id: ${params.externalId}`,
    )
}
