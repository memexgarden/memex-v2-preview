import type { TweetContentEntity } from '@app/common/features/page-interactions/types'

export const TWITTER_MAIN_WORLD_MESSAGE_SOURCE =
    'memex-twitter-main-world-observer'
export const TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE =
    'memex-twitter-isolated-content-script'

export type TwitterPageTweetMetadata = {
    external_id: string
    text: string
    author_name: string
    author_handle: string
} & Pick<
    TweetContentEntity,
    | 'author_id'
    | 'author_profile_image_url'
    | 'author_verified'
    | 'author_verified_type'
    | 'title'
    | 'published_at'
>

export interface TwitterMetadataMessage {
    source: typeof TWITTER_MAIN_WORLD_MESSAGE_SOURCE
    type: 'tweet-metadata'
    tweets: TwitterPageTweetMetadata[]
}

export interface TwitterMetadataRequestMessage {
    source: typeof TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE
    type: 'request-tweet-metadata'
    tweetId: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function asTrimmedString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

function parseTweetMetadata(value: unknown): TwitterPageTweetMetadata | null {
    const record = asRecord(value)
    const externalId = asTrimmedString(record?.external_id)
    const text = asTrimmedString(record?.text)
    if (!externalId || !/^\d+$/.test(externalId) || !text) {
        return null
    }

    const authorId = asTrimmedString(record?.author_id)
    const authorName = asTrimmedString(record?.author_name)
    const authorHandle = asTrimmedString(record?.author_handle)
    const authorProfileImageUrl = asTrimmedString(
        record?.author_profile_image_url,
    )
    const authorVerifiedType = asTrimmedString(record?.author_verified_type)
    const title = asTrimmedString(record?.title)
    const publishedAt =
        typeof record?.published_at === 'number' &&
        Number.isFinite(record.published_at)
            ? record.published_at
            : undefined

    return {
        external_id: externalId,
        text,
        author_name: authorName ?? '',
        author_handle: authorHandle ?? '',
        ...(authorId ? { author_id: authorId } : {}),
        ...(authorProfileImageUrl
            ? { author_profile_image_url: authorProfileImageUrl }
            : {}),
        ...(typeof record?.author_verified === 'boolean'
            ? { author_verified: record.author_verified }
            : {}),
        ...(authorVerifiedType
            ? { author_verified_type: authorVerifiedType }
            : {}),
        ...(title ? { title } : {}),
        ...(publishedAt != null ? { published_at: publishedAt } : {}),
    }
}

export function parseTwitterMetadataMessage(
    value: unknown,
): TwitterMetadataMessage | null {
    const record = asRecord(value)
    if (
        record?.source !== TWITTER_MAIN_WORLD_MESSAGE_SOURCE ||
        record.type !== 'tweet-metadata' ||
        !Array.isArray(record.tweets)
    ) {
        return null
    }

    const tweets = record.tweets
        .slice(0, 100)
        .map(parseTweetMetadata)
        .filter((tweet): tweet is TwitterPageTweetMetadata => tweet != null)
    if (tweets.length === 0) {
        return null
    }

    return {
        source: TWITTER_MAIN_WORLD_MESSAGE_SOURCE,
        type: 'tweet-metadata',
        tweets,
    }
}

export function parseTwitterMetadataRequestMessage(
    value: unknown,
): TwitterMetadataRequestMessage | null {
    const record = asRecord(value)
    const tweetId = asTrimmedString(record?.tweetId)
    if (
        record?.source !== TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE ||
        record.type !== 'request-tweet-metadata' ||
        !tweetId ||
        !/^\d+$/.test(tweetId)
    ) {
        return null
    }

    return {
        source: TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE,
        type: 'request-tweet-metadata',
        tweetId,
    }
}
