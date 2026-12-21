import type { TwitterProfileBioLink } from '@app/common/features/page-interactions/types'
import type {
    TwitterAuthenticatedUserProfile,
    TwitterServiceInterface,
} from '../../twitter/types'
import { SocialContentProviderError } from './provider-config'
import type { SocialContentProviderServiceInterface } from '../types'
import {
    asRecord,
    asArray,
    asNumber,
    firstValue,
    firstString,
    extractProviderPost,
    normalizeMediaEntries,
    xPostUrl,
} from './payload-helpers'

function toTwitterTweetPayload(payload: unknown, tweetId: string): unknown {
    const twitter = asRecord(firstValue(payload, ['twitter']))
    if (twitter) {
        const core = asRecord(twitter.core) ?? {}
        const userResult = asRecord(core.user_result)
        const user = asRecord(userResult?.result)
        const userLegacy = asRecord(user?.legacy) ?? {}
        const normalizedUserResult = userResult
            ? {
                  ...userResult,
                  ...(user
                      ? {
                            result: {
                                ...user,
                                core: {
                                    ...(asRecord(user.core) ?? {}),
                                    name: firstString(user, [
                                        'core.name',
                                        'legacy.name',
                                    ]),
                                    screen_name: firstString(user, [
                                        'core.screen_name',
                                        'legacy.screen_name',
                                    ]),
                                },
                                legacy: userLegacy,
                            },
                        }
                      : {}),
              }
            : undefined
        return {
            result: {
                tweetResult: {
                    result: {
                        ...twitter,
                        core: {
                            ...core,
                            ...(normalizedUserResult
                                ? { user_results: normalizedUserResult }
                                : {}),
                        },
                    },
                },
            },
        }
    }
    const source = extractProviderPost(payload) ?? asRecord(payload) ?? {}
    const content = asRecord(source.content) ?? {}
    const author =
        asRecord(firstValue(source, ['author', 'user', 'owner'])) ?? {}
    const authorHandle =
        firstString(author, ['username', 'handle', 'screen_name']) ?? 'unknown'
    const authorName =
        firstString(author, ['name', 'full_name', 'display_name']) ??
        authorHandle
    const contentMediaValue = firstValue(content, ['media_urls', 'mediaUrls'])
    const contentMediaEntries = Array.isArray(contentMediaValue)
        ? contentMediaValue
        : contentMediaValue != null
          ? [contentMediaValue]
          : []
    const media = [
        ...normalizeMediaEntries(source),
        ...contentMediaEntries.map((url) => ({ type: 'photo', url })),
    ].flatMap((entry) => {
        const url = firstString(entry, [
            'url',
            'media_url',
            'media_url_https',
            'src',
            'thumbnail_url',
        ])
        if (!url) {
            return []
        }
        const videoUrl = firstString(entry, [
            'video_url',
            'play_url',
            'download_url',
            'url',
        ])
        const isVideo =
            firstString(entry, [
                'kind',
                'type',
                'media_type',
            ])?.toLowerCase() === 'video' ||
            !!firstString(entry, ['video_url', 'play_url'])
        return [
            isVideo
                ? {
                      type: 'video',
                      media_url_https:
                          firstString(entry, ['thumbnail_url', 'thumb']) ?? url,
                      video_info: {
                          duration_millis:
                              (asNumber(
                                  firstValue(entry, [
                                      'duration_ms',
                                      'durationMillis',
                                  ]),
                              ) ??
                                  0) ||
                              undefined,
                          variants: videoUrl
                              ? [
                                    {
                                        content_type: 'video/mp4',
                                        url: videoUrl,
                                    },
                                ]
                              : [],
                      },
                  }
                : { type: 'photo', media_url_https: url },
        ]
    })
    const links = asArray(
        firstValue(source, ['links', 'urls', 'entities.urls']),
    ).flatMap((entry) => {
        const expandedUrl =
            typeof entry === 'string'
                ? entry
                : firstString(entry, ['expanded_url', 'url'])
        if (!expandedUrl) {
            return []
        }
        if (typeof entry === 'string') {
            return [{ expanded_url: expandedUrl, url: expandedUrl }]
        }
        const record = asRecord(entry)
        return [
            {
                ...(record ?? {}),
                expanded_url: expandedUrl,
                url: firstString(entry, ['url']) ?? expandedUrl,
            },
        ]
    })
    const quotedReference = asArray(
        firstValue(source, [
            'references',
            'referenced_posts',
            'referenced_tweets',
        ]),
    )
        .map(asRecord)
        .find(
            (reference) =>
                reference != null &&
                firstString(reference, ['type']) === 'quoted',
        )
    const quotedTweetId = quotedReference
        ? firstString(quotedReference, ['id'])
        : undefined

    return {
        result: {
            tweetResult: {
                result: {
                    rest_id: firstString(source, ['id', 'tweet_id']) ?? tweetId,
                    legacy: {
                        full_text:
                            firstString(content, [
                                'text',
                                'full_text',
                                'caption',
                            ]) ??
                            firstString(source, [
                                'text',
                                'full_text',
                                'content',
                                'caption',
                            ]) ??
                            '',
                        created_at: firstString(source, [
                            'created_at',
                            'published_at',
                            'timestamp',
                            'date',
                        ]),
                        ...(quotedTweetId
                            ? { quoted_status_id_str: quotedTweetId }
                            : {}),
                        extended_entities: { media },
                        entities: { media, urls: links },
                    },
                    core: {
                        user_results: {
                            result: {
                                rest_id:
                                    firstString(author, ['id', 'user_id']) ??
                                    authorHandle,
                                core: {
                                    name: authorName,
                                    screen_name: authorHandle,
                                },
                            },
                        },
                    },
                },
            },
        },
    }
}

function getTwitterProfileBioLinks(
    profile: Record<string, unknown>,
): TwitterProfileBioLink[] {
    return asArray(
        firstValue(profile, [
            'links',
            'bio_links',
            'entities.description.urls',
            'entities.url.urls',
        ]),
    ).flatMap((entry) => {
        const expandedUrl =
            typeof entry === 'string'
                ? entry
                : firstString(entry, ['expanded_url', 'url'])
        if (!expandedUrl) {
            return []
        }
        const shortUrl =
            typeof entry === 'string'
                ? entry
                : (firstString(entry, ['short_url', 'url']) ?? expandedUrl)
        return [{ short_url: shortUrl, expanded_url: expandedUrl }]
    })
}

function toTwitterProfilePayload(payload: unknown): unknown {
    const profile = asRecord(
        firstValue(payload, ['profile', 'user', 'author']),
    ) ??
        asRecord(payload) ?? { username: 'unknown' }
    const handle =
        firstString(profile, ['username', 'handle', 'screen_name']) ?? 'unknown'
    const name =
        firstString(profile, ['name', 'full_name', 'display_name']) ?? handle
    const bioLinks = getTwitterProfileBioLinks(profile).map((link) => ({
        url: link.short_url,
        expanded_url: link.expanded_url,
    }))

    return {
        result: {
            data: {
                user: {
                    result: {
                        rest_id:
                            firstString(profile, ['id', 'user_id']) ?? handle,
                        core: { name, screen_name: handle },
                        avatar: {
                            image_url: firstString(profile, [
                                'profile_image_url',
                                'avatar_url',
                                'avatar.url',
                                'avatar',
                            ]),
                        },
                        legacy: {
                            description:
                                firstString(profile, ['description', 'bio']) ??
                                '',
                            profile_banner_url: firstString(profile, [
                                'profile_banner_url',
                                'banner_url',
                            ]),
                            entities: { description: { urls: bioLinks } },
                        },
                    },
                },
            },
        },
    }
}

function toAuthenticatedTwitterProfile(
    payload: unknown,
): TwitterAuthenticatedUserProfile {
    const profile =
        asRecord(firstValue(payload, ['profile', 'user', 'author'])) ??
        asRecord(payload)
    if (!profile) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing an X profile',
        })
    }
    const username = firstString(profile, ['username', 'handle', 'screen_name'])
    return {
        id: firstString(profile, ['id', 'user_id']) ?? username ?? 'unknown',
        name:
            firstString(profile, ['name', 'full_name', 'display_name']) ?? null,
        username: username ?? null,
        description:
            firstString(profile, ['description', 'bio', 'biography']) ?? null,
        bioLinks: getTwitterProfileBioLinks(profile),
        profileImageUrl:
            firstString(profile, [
                'profile_image_url',
                'avatar_url',
                'avatar.url',
                'avatar',
            ]) ?? null,
        profileBannerUrl:
            firstString(profile, [
                'profile_banner_url',
                'banner_url',
                'banner.url',
            ]) ?? null,
    }
}

export function wrapTwitterService(params: {
    provider: SocialContentProviderServiceInterface
    legacy: TwitterServiceInterface
    xApiBearerToken?: string
}): TwitterServiceInterface {
    const defaultCredentials = {
        upstreamBearerToken: params.xApiBearerToken,
    }
    return {
        fetchBroadcast: (broadcastId) =>
            params.legacy.fetchBroadcast(broadcastId),
        fetchTweet: async (tweetId, options) => {
            if (options?.provider === 'rapidapi') {
                return params.legacy.fetchTweet(tweetId, {
                    provider: 'rapidapi',
                })
            }
            return toTwitterTweetPayload(
                await params.provider.acquire(
                    'x-post',
                    { url: xPostUrl(tweetId) },
                    {
                        upstreamBearerToken:
                            options?.bearerToken ??
                            defaultCredentials.upstreamBearerToken,
                    },
                ),
                tweetId,
            )
        },
        fetchUserProfileByUsername: async (username, options) => {
            if (options?.provider === 'rapidapi') {
                return params.legacy.fetchUserProfileByUsername(username, {
                    provider: 'rapidapi',
                })
            }
            return toTwitterProfilePayload(
                await params.provider.acquire(
                    'x-profile',
                    { handle: username },
                    defaultCredentials,
                ),
            )
        },
        resolveTcoUrl: (url) => params.legacy.resolveTcoUrl(url),
        fetchPublicXUserProfileByUsername: async (username, options) => {
            if (options?.provider === 'rapidapi') {
                return params.legacy.fetchPublicXUserProfileByUsername(
                    username,
                    { provider: 'rapidapi' },
                )
            }
            return toAuthenticatedTwitterProfile(
                await params.provider.acquire(
                    'x-profile',
                    { handle: username },
                    {
                        upstreamBearerToken:
                            options?.bearerToken ??
                            defaultCredentials.upstreamBearerToken,
                    },
                ),
            )
        },
        fetchPublicXUserProfileByUserId: async (userId, options) =>
            toAuthenticatedTwitterProfile(
                await params.provider.acquire(
                    'x-profile',
                    { userId },
                    {
                        upstreamBearerToken:
                            options?.bearerToken ??
                            defaultCredentials.upstreamBearerToken,
                    },
                ),
            ),
        fetchAuthenticatedUserProfile: async (options) =>
            toAuthenticatedTwitterProfile(
                await params.provider.acquire(
                    'x-authenticated-profile',
                    {},
                    { upstreamBearerToken: options.accessToken },
                ),
            ),
        fetchRemoteImageAsset: (sourceUrl) =>
            params.legacy.fetchRemoteImageAsset(sourceUrl),
    }
}
