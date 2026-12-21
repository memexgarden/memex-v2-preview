import type {
    YoutubeChannelInfo,
    YoutubeChannelVideo,
} from '~/features/youtube/types'
import { SocialContentProviderError } from './provider-config'
import {
    asRecord,
    asArray,
    asString,
    asCompactNumber,
    normalizeProviderUrl,
    firstValue,
    firstString,
    youtubeVideoIdFromUrl,
    normalizeMediaEntries,
} from './payload-helpers'

export function youtubeChannelInput(
    channelIdentifier: string,
): Record<string, string> {
    const value = channelIdentifier.trim()
    if (/^UC[A-Za-z0-9_-]{20,}$/.test(value)) {
        return { channelId: value }
    }
    if (/^@[A-Za-z0-9._-]+$/.test(value)) {
        return { handle: value }
    }
    try {
        const url = new URL(value)
        const parts = url.pathname.split('/').filter(Boolean)
        if (parts[0] === 'channel' && parts[1]) {
            return { channelId: parts[1] }
        }
        if (parts[0]?.startsWith('@')) {
            return { handle: parts[0] }
        }
        return {}
    } catch {
        return { handle: value }
    }
}

export function normalizeYoutubeChannel(payload: unknown): YoutubeChannelInfo {
    const profile =
        asRecord(
            firstValue(payload, ['youtube', 'author', 'channel', 'profile']),
        ) ?? asRecord(payload)
    if (!profile) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing a YouTube channel',
        })
    }
    const extension = asRecord(profile.ext) ?? {}
    const id = firstString(profile, ['id', 'channel_id', 'channelId'])
    if (!id) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing a YouTube channel id',
        })
    }
    const avatarUrl = normalizeProviderUrl(
        firstString(profile, [
            'avatar_url',
            'avatar.url',
            'profile_picture_url',
        ]) ??
            asArray(profile.avatar)
                .map((entry) => firstString(entry, ['url', 'src']))
                .findLast(Boolean),
    )
    const bannerUrl = normalizeProviderUrl(
        firstString(profile, ['banner_url', 'banner.url', 'cover_url']) ??
            asArray(profile.banner)
                .map((entry) => firstString(entry, ['url', 'src']))
                .findLast(Boolean),
    )
    return {
        id,
        title: firstString(profile, [
            'display_name',
            'name',
            'title',
            'username',
        ]),
        description: firstString(profile, ['bio', 'description']),
        channelHandle: firstString(profile, [
            'username',
            'handle',
            'channel_handle',
        ]),
        country:
            firstString(profile, ['country', 'country_code', 'countryCode']) ??
            firstString(extension, ['country', 'country_code', 'countryCode']),
        avatarUrl,
        avatar: avatarUrl ? [{ url: avatarUrl }] : undefined,
        banner: bannerUrl ? [{ url: bannerUrl }] : undefined,
        videosCount: asCompactNumber(
            firstValue(profile, [
                'videoCount',
                'videosCount',
                'video_count',
                'videos_count',
                'ext.videos',
                'ext.video_count',
                'ext.videos_count',
                'ext.posts',
            ]),
        ),
        subscriberCount: asCompactNumber(
            firstValue(profile, [
                'subscriberCount',
                'subscriber_count',
                'subscribers',
                'followers',
                'ext.subscribers',
                'ext.subscriber_count',
                'ext.subscriberCount',
                'ext.followers',
            ]),
        ),
    }
}

export function normalizeYoutubeChannelSearch(
    payload: unknown,
): YoutubeChannelInfo[] {
    const entries = Array.isArray(payload)
        ? payload
        : asArray(
              firstValue(payload, [
                  'youtube.data',
                  'youtube.channels',
                  'youtube.items',
                  'data',
                  'channels',
                  'items',
              ]),
          )
    const seenChannelIds = new Set<string>()

    return entries.flatMap((value): YoutubeChannelInfo[] => {
        const channel = asRecord(value)
        if (!channel) return []
        const resultType = firstString(channel, ['type'])?.toLowerCase()
        if (resultType && resultType !== 'channel') return []

        const id = firstString(channel, ['channelId', 'channel_id', 'id'])
        if (!id || seenChannelIds.has(id)) return []
        seenChannelIds.add(id)

        const avatarUrl = normalizeProviderUrl(
            firstString(channel, [
                'avatarUrl',
                'avatar_url',
                'thumbnailUrl',
                'thumbnail_url',
            ]) ??
                asArray(firstValue(channel, ['thumbnail', 'avatar']))
                    .toReversed()
                    .map(
                        (entry) =>
                            firstString(entry, ['url', 'src']) ??
                            asString(entry),
                    )
                    .find(Boolean),
        )

        return [
            {
                id,
                title: firstString(channel, [
                    'title',
                    'channelTitle',
                    'display_name',
                    'name',
                ]),
                description: firstString(channel, ['description', 'bio']),
                channelHandle: firstString(channel, [
                    'channelHandle',
                    'channel_handle',
                    'handle',
                    'username',
                ]),
                avatarUrl,
                avatar: avatarUrl ? [{ url: avatarUrl }] : undefined,
                videosCount: asCompactNumber(
                    firstValue(channel, [
                        'videoCount',
                        'videosCount',
                        'video_count',
                    ]),
                ),
                subscriberCount: asCompactNumber(
                    firstValue(channel, [
                        'subscriberCount',
                        'subscriber_count',
                        'subscribers',
                        'followers',
                    ]),
                ),
            },
        ]
    })
}

export function normalizeYoutubeChannelVideos(
    payload: unknown,
): YoutubeChannelVideo[] {
    return asArray(firstValue(payload, ['items', 'videos', 'data'])).flatMap(
        (entry): YoutubeChannelVideo[] => {
            const item = asRecord(entry)
            const post = asRecord(firstValue(item, ['post', 'video'])) ?? item
            if (!post) return []
            const extension = asRecord(post.ext) ?? {}
            const content = asRecord(post.content) ?? {}
            const media = normalizeMediaEntries(post)
            const postUrl = firstString(post, ['url', 'permalink'])
            const videoId =
                firstString(post, ['id', 'video_id', 'videoId']) ??
                youtubeVideoIdFromUrl(postUrl)
            if (!videoId) return []
            const thumbnailUrl =
                firstString(post, [
                    'thumbnail_url',
                    'thumbnail.url',
                    'image_url',
                ]) ??
                media
                    .map((value) =>
                        firstString(value, [
                            'thumbnail_url',
                            'image_url',
                            'url',
                        ]),
                    )
                    .find(Boolean)
            const publishedAt = firstString(post, [
                'published_at',
                'publishedAt',
                'timestamp',
                'date',
            ])
            return [
                {
                    videoId,
                    title:
                        firstString(extension, ['title']) ??
                        firstString(content, ['title']) ??
                        firstString(post, ['title', 'name', 'text']),
                    description:
                        firstString(extension, ['description']) ??
                        firstString(content, ['description', 'text']) ??
                        firstString(post, ['description']),
                    thumbnailUrl,
                    publishedAt,
                    publishedText:
                        firstString(post, [
                            'published_text',
                            'publishedText',
                        ]) ?? publishedAt,
                },
            ]
        },
    )
}
