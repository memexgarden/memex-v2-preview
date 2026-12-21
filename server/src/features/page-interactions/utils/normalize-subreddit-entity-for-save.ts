import {
    REDDIT_ORIGIN,
    type SubredditContentEntity,
} from './save-content-entity-shared'

import { getPreferredString } from './get-preferred-string'
import { resolveSubredditName } from './resolve-subreddit-name'

export function normalizeSubredditEntityForSave(params: {
    entity: Partial<SubredditContentEntity>
    externalId: string
}): Partial<SubredditContentEntity> {
    const subredditName = resolveSubredditName({
        entity: params.entity,
        externalId: params.externalId,
    })

    return {
        ...params.entity,
        type: 'subreddit',
        external_id: params.externalId,
        subreddit_name: subredditName,
        subreddit_id:
            getPreferredString(params.entity.subreddit_id) ??
            `t5_${subredditName.toLowerCase()}`,
        url:
            getPreferredString(params.entity.url) ??
            `${REDDIT_ORIGIN}/r/${subredditName}/`,
    }
}
