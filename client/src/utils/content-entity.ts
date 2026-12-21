import type {
    ContentEntity,
    FacebookContentEntity,
    ImageContentEntity,
    RedditContentEntity,
    SubredditContentEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
    YoutubeChannelContentEntity,
} from '@app/common/features/page-interactions/types'

export const resolveEntityFromCache = (
    cache: Record<string, ContentEntity>,
    id?: string,
): ContentEntity | undefined => {
    if (!id) {
        return undefined
    }

    return cache[id]
}

export const getEntityShareTitle = (
    entity: ContentEntity,
): string | undefined => {
    switch (entity.type) {
        case 'web':
        case 'substack':
        case 'audiobook':
        case 'book':
        case 'pdf':
        case 'youtube':
        case 'youtubeShorts':
        case 'substackPublication':
            return entity.title || undefined
        case 'image':
            return (
                (entity as ImageContentEntity).source_title ||
                (entity as ImageContentEntity).description ||
                undefined
            )
        case 'twitter':
            return (entity as TweetContentEntity).title || undefined
        case 'twitterProfile':
            return (
                (entity as TwitterProfileContentEntity).author_name ||
                (entity as TwitterProfileContentEntity).author_handle ||
                undefined
            )
        case 'youtubeChannel':
            return (
                (entity as YoutubeChannelContentEntity).title ||
                (entity as YoutubeChannelContentEntity).channel_handle ||
                undefined
            )
        case 'facebook':
            return (entity as FacebookContentEntity).text || undefined
        case 'reddit':
            return (entity as RedditContentEntity).title || undefined
        case 'subreddit':
            return (
                (entity as SubredditContentEntity).title ||
                (entity as SubredditContentEntity).subreddit_name ||
                undefined
            )
        default:
            return undefined
    }
}
