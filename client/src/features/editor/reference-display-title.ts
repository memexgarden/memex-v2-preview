import type {
    ChatThreadEntity,
    ContentEntity,
    FacebookContentEntity,
    LinkedInContentEntity,
    PageEntity,
    PdfContentEntity,
    RedditContentEntity,
    SubstackPublicationContentEntity,
    TiktokContentEntity,
    RumbleChannelContentEntity,
    RumbleContentEntity,
    TranscribedMediaContentEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
    YoutubeChannelContentEntity,
    YoutubeVideoLikeContentEntity,
} from '@app/common/features/page-interactions/types'

export { withLocalReferenceDisplayTitleFallback } from '@/utils/reference-display-title'

export const pickFirstNonEmptyString = (
    ...values: unknown[]
): string | undefined => {
    for (const value of values) {
        if (typeof value === 'string' && value.length > 0) {
            return value
        }
    }
    return undefined
}

export const getReferenceContentTitle = (
    entity: ContentEntity,
): string | undefined => {
    switch (entity.type) {
        case 'web':
        case 'pdf':
        case 'youtube':
        case 'youtubeShorts':
            return pickFirstNonEmptyString(
                (
                    entity as
                        | PageEntity
                        | PdfContentEntity
                        | YoutubeVideoLikeContentEntity
                ).title,
            )
        case 'substackPublication': {
            const publicationEntity = entity as SubstackPublicationContentEntity
            return pickFirstNonEmptyString(
                publicationEntity.title,
                publicationEntity.author_name,
                publicationEntity.feed_url,
                'Substack publication',
            )
        }
        case 'youtubeChannel': {
            const channelEntity = entity as YoutubeChannelContentEntity
            return pickFirstNonEmptyString(
                channelEntity.title,
                channelEntity.channel_handle,
                'YouTube channel',
            )
        }
        case 'reddit': {
            const redditEntity = entity as RedditContentEntity
            return pickFirstNonEmptyString(
                redditEntity.title,
                redditEntity.text,
            )
        }
        case 'linkedin':
            return pickFirstNonEmptyString(
                (entity as LinkedInContentEntity).text,
            )
        case 'facebook':
            return pickFirstNonEmptyString(
                (entity as FacebookContentEntity).text,
            )
        case 'twitter': {
            const tweetEntity = entity as TweetContentEntity
            return pickFirstNonEmptyString(tweetEntity.title, tweetEntity.text)
        }
        case 'twitterProfile':
            const twitterProfileEntity = entity as TwitterProfileContentEntity
            return pickFirstNonEmptyString(
                twitterProfileEntity.author_name,
                twitterProfileEntity.author_handle,
                'X profile',
            )
        case 'tiktok': {
            const tiktokEntity = entity as TiktokContentEntity & {
                title?: string | null
            }
            return pickFirstNonEmptyString(
                tiktokEntity.title,
                tiktokEntity.description,
                tiktokEntity.author?.nickname,
                tiktokEntity.author?.uniqueId
                    ? `@${tiktokEntity.author.uniqueId}`
                    : undefined,
                'TikTok video',
            )
        }
        case 'rumble':
            return pickFirstNonEmptyString(
                (entity as RumbleContentEntity).title,
                'Rumble video',
            )
        case 'rumbleChannel':
            return pickFirstNonEmptyString(
                (entity as RumbleChannelContentEntity).title,
                'Rumble channel',
            )
        case 'transcribedMedia':
            return pickFirstNonEmptyString(
                (entity as TranscribedMediaContentEntity).metadata.page_title,
                'Media',
            )
        case 'chatThread':
            return pickFirstNonEmptyString(
                (entity as ChatThreadEntity).title,
                'Chat Thread',
            )
        default:
            return undefined
    }
}
