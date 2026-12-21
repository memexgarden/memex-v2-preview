import type {
    Reddit3PostResponse,
    RedditServiceInterface,
    RedditSubredditInfoResponse,
    UnsavedRedditContentEntity,
    UnsavedSubredditContentEntity,
} from '../../reddit/types'
import {
    SocialContentProviderError,
    type SocialContentProviderConfig,
} from './provider-config'
import {
    asRecord,
    asArray,
    asString,
    asNumber,
    firstValue,
    firstString,
    extractProviderPost,
    normalizeMediaEntries,
    normalizeEpochSeconds,
} from './payload-helpers'
import type { AcquireSocialContent } from '../types'
import { currentProviderMode } from './provider-response-tape'

type NormalizedRedditComment =
    Reddit3PostResponse['body']['post_comments'][number]

function normalizeRedditComment(
    value: unknown,
): NormalizedRedditComment | null {
    const wrapper = asRecord(value)
    const comment = asRecord(firstValue(wrapper, ['comment'])) ?? wrapper
    if (!comment) return null
    const author = asRecord(comment.author) ?? {}
    const content = asRecord(comment.content) ?? {}
    const engagement = asRecord(comment.engagement) ?? {}
    const id = firstString(comment, ['id', 'comment_id'])
    const text =
        firstString(content, ['text', 'body']) ??
        firstString(comment, ['text', 'body', 'content'])
    if (!id || !text) return null
    return {
        id,
        author:
            firstString(author, ['username', 'display_name', 'name']) ??
            firstString(comment, ['author_name', 'author']) ??
            '[deleted]',
        content: text,
        score: asNumber(firstValue(engagement, ['likes', 'score', 'upvotes'])),
        created_utc: normalizeEpochSeconds(
            firstValue(comment, ['published_at', 'created_at', 'timestamp']),
        ),
        replies: asArray(firstValue(comment, ['replies', 'items']))
            .map(normalizeRedditComment)
            .filter((reply): reply is NormalizedRedditComment => reply != null),
    }
}

function subredditFromUrl(value: string): string | undefined {
    try {
        const match = new URL(value).pathname.match(/^\/r\/([^/]+)/i)
        return match?.[1]
    } catch {
        return undefined
    }
}

function toReddit3PostResponse(params: {
    postPayload: unknown
    commentsPayload: unknown
    sourceUrl: string
}): Reddit3PostResponse {
    const post =
        asRecord(firstValue(params.postPayload, ['reddit'])) ??
        extractProviderPost(params.postPayload)
    if (!post) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing a Reddit post',
        })
    }
    const extension = asRecord(post.ext) ?? {}
    const content = asRecord(post.content) ?? {}
    const author = asRecord(post.author) ?? {}
    const engagement = asRecord(post.engagement) ?? {}
    const postId = firstString(post, ['id', 'post_id'])
    const postUrl = firstString(post, ['permalink', 'url']) ?? params.sourceUrl
    const subreddit =
        firstString(extension, ['subreddit', 'subreddit_name']) ??
        firstString(post, ['subreddit']) ??
        subredditFromUrl(postUrl)
    if (!postId || !subreddit) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing Reddit post identity',
        })
    }
    const contentMediaValue = firstValue(content, ['media_urls', 'mediaUrls'])
    const contentMediaUrls = (
        Array.isArray(contentMediaValue)
            ? contentMediaValue
            : contentMediaValue != null
              ? [contentMediaValue]
              : []
    ).flatMap((value) => {
        const url = asString(value)
        return url ? [url] : []
    })
    const contentThumbnailUrl = firstString(content, [
        'thumbnail_url',
        'thumbnailUrl',
    ])
    const contentDuration = asNumber(
        firstValue(content, ['duration_seconds', 'durationSeconds']),
    )
    const contentLooksLikeVideo =
        contentDuration != null ||
        contentMediaUrls.some((url) =>
            /\.(?:m3u8|mp4|webm)(?:[?#]|$)/i.test(url),
        )
    const media = [
        ...normalizeMediaEntries(post),
        ...contentMediaUrls.map((url) =>
            contentLooksLikeVideo
                ? {
                      type: 'video',
                      video_url: url,
                      url,
                      ...(contentThumbnailUrl
                          ? { thumbnail_url: contentThumbnailUrl }
                          : {}),
                      ...(contentDuration != null
                          ? { duration_seconds: contentDuration }
                          : {}),
                  }
                : { type: 'image', url },
        ),
    ]
    const redditVideo = asRecord(
        firstValue(post, ['secure_media.reddit_video']),
    )
    if (redditVideo) {
        media.push({ type: 'video', ...redditVideo })
    }
    const video = media.find((entry) => {
        const type = firstString(entry, [
            'kind',
            'type',
            'media_type',
        ])?.toLowerCase()
        return (
            type === 'video' ||
            ('video_url' in entry && !!entry.video_url) ||
            ('play_url' in entry && !!entry.play_url)
        )
    })
    const videoUrl = video
        ? firstString(video, ['video_url', 'play_url', 'download_url', 'url'])
        : undefined
    const videoThumbnail = video
        ? firstString(video, [
              'thumbnail_url',
              'image_url',
              'thumb',
              'cover_url',
          ])
        : undefined
    const imageUrls = media.flatMap((entry) => {
        const type = firstString(entry, [
            'kind',
            'type',
            'media_type',
        ])?.toLowerCase()
        const url = firstString(entry, ['image_url', 'url', 'src'])
        return url && entry !== video && type !== 'video' ? [url] : []
    })
    for (const preview of asArray(firstValue(post, ['preview.images']))) {
        const url = firstString(preview, ['source.url', 'url'])
        if (url && !imageUrls.includes(url)) {
            imageUrls.push(url)
        }
    }
    const comments = asArray(
        firstValue(params.commentsPayload, ['items', 'comments', 'data']),
    )
        .map(normalizeRedditComment)
        .filter(
            (comment): comment is NormalizedRedditComment => comment != null,
        )
    const selfText =
        firstString(extension, ['selftext', 'body']) ??
        firstString(content, ['body', 'description']) ??
        firstString(post, ['selftext', 'body']) ??
        ''
    let permalink = postUrl
    try {
        permalink = new URL(postUrl).pathname
    } catch {
        permalink = postUrl
    }

    return {
        meta: {
            totalComments:
                asNumber(
                    firstValue(engagement, ['comments', 'comment_count']),
                ) ??
                asNumber(firstValue(post, ['num_comments'])) ??
                comments.length,
        },
        body: {
            post: {
                id: postId,
                subreddit,
                subreddit_id:
                    firstString(extension, ['subreddit_id']) ??
                    `t5_${subreddit.toLowerCase()}`,
                title:
                    firstString(extension, ['title']) ??
                    firstString(content, ['title', 'text']) ??
                    firstString(post, ['title']) ??
                    '',
                selftext: selfText,
                author:
                    firstString(author, ['username', 'display_name', 'name']) ??
                    firstString(post, ['author']) ??
                    '[deleted]',
                permalink,
                url: postUrl,
                url_overridden_by_dest:
                    firstString(extension, ['external_url', 'link_url']) ??
                    imageUrls[0] ??
                    postUrl,
                thumbnail: videoThumbnail,
                is_self: !videoUrl && imageUrls.length === 0 && !!selfText,
                is_video: !!videoUrl,
                created_utc: normalizeEpochSeconds(
                    firstValue(post, [
                        'published_at',
                        'created_at',
                        'timestamp',
                    ]),
                ),
                preview:
                    imageUrls.length > 0
                        ? {
                              images: imageUrls.map((url) => ({
                                  source: { url },
                              })),
                          }
                        : undefined,
                secure_media: videoUrl
                    ? {
                          reddit_video: {
                              fallback_url: videoUrl,
                              hls_url:
                                  firstString(video, [
                                      'hls_url',
                                      'audio_url',
                                  ]) ?? videoUrl,
                              duration: asNumber(
                                  firstValue(video, [
                                      'duration',
                                      'duration_seconds',
                                  ]),
                              ),
                          },
                      }
                    : undefined,
            },
            post_comments: comments,
        },
    }
}

function toSubredditResponse(
    payload: unknown,
    requestedName: string,
): RedditSubredditInfoResponse {
    const profile =
        asRecord(
            firstValue(payload, [
                'reddit.body',
                'author',
                'profile',
                'subreddit',
            ]),
        ) ?? asRecord(payload)
    if (!profile) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing subreddit details',
        })
    }
    const extension = asRecord(profile.ext) ?? {}
    const subredditName =
        firstString(profile, ['username', 'display_name', 'name']) ??
        requestedName.replace(/^r\//i, '')
    return {
        data: {
            id:
                firstString(profile, ['id', 'subreddit_id']) ??
                `t5_${subredditName.toLowerCase()}`,
            display_name: subredditName,
            title:
                firstString(profile, ['display_name', 'name', 'title']) ??
                subredditName,
            public_description: firstString(profile, [
                'public_description',
                'bio',
                'description',
            ]),
            subscribers: asNumber(
                firstValue(profile, ['followers', 'subscribers']),
            ),
            active_user_count: asNumber(
                firstValue(extension, [
                    'active_users',
                    'active_user_count',
                    'weekly_active_users',
                    'online',
                ]),
            ),
            icon_img: firstString(profile, [
                'icon_img',
                'community_icon',
                'avatar_url',
                'profile_picture_url',
            ]),
            banner_img: firstString(profile, [
                'banner_img',
                'banner_background_image',
                'banner_url',
                'cover_url',
            ]),
        },
    }
}

function normalizeRedditPostUrlForReddit3(url: string): string {
    const parsedUrl = new URL(url, 'https://www.reddit.com')
    if (
        parsedUrl.hostname === 'reddit.com' ||
        parsedUrl.hostname.endsWith('.reddit.com')
    ) {
        parsedUrl.hostname = 'www.reddit.com'
    }
    parsedUrl.search = ''
    parsedUrl.hash = ''
    return parsedUrl.toString()
}

export function wrapRedditService(params: {
    config: SocialContentProviderConfig
    acquire: AcquireSocialContent
    legacy: RedditServiceInterface
    mapReddit3PostToEntity: (
        response: Reddit3PostResponse,
    ) => UnsavedRedditContentEntity
    mapSubredditAboutToEntity: (
        response: RedditSubredditInfoResponse,
        options: { subredditName: string },
    ) => UnsavedSubredditContentEntity
}): RedditServiceInterface {
    const fetchPostByUrl: RedditServiceInterface['fetchPostByUrl'] = async (
        url,
    ) => {
        const normalizedUrl = normalizeRedditPostUrlForReddit3(url)
        const postPayload = await params.acquire('reddit-post', {
            url: normalizedUrl,
        })
        const commentsPayload =
            currentProviderMode(params.config.mode) === 'memex'
                ? postPayload
                : await params.acquire('reddit-comments', {
                      url: normalizedUrl,
                  })
        const body = toReddit3PostResponse({
            postPayload,
            commentsPayload,
            sourceUrl: normalizedUrl,
        })
        return {
            body,
            entity: params.mapReddit3PostToEntity(body),
            rateLimit: {},
        }
    }
    return {
        fetchPostByUrl,
        fetchRedditPost: async (permalink) => {
            const result = await fetchPostByUrl(
                new URL(permalink, 'https://www.reddit.com').toString(),
            )
            const now = Date.now()
            return {
                data: {
                    children: [
                        {
                            data: {
                                ...result.entity,
                                created_at: now,
                                updated_at: now,
                            },
                        },
                    ],
                },
            }
        },
        fetchSubredditByName: async (name) => {
            const subredditName = name.trim().replace(/^r\//i, '')
            if (!subredditName) {
                throw new Error('Subreddit name is required')
            }
            const body = toSubredditResponse(
                await params.acquire('reddit-subreddit', {
                    subreddit: subredditName,
                }),
                subredditName,
            )
            return {
                body,
                entity: params.mapSubredditAboutToEntity(body, {
                    subredditName,
                }),
            }
        },
        fetchRemoteAsset: (sourceUrl) =>
            params.legacy.fetchRemoteAsset(sourceUrl),
        resolveVideoAudioFileUrl: (videoUrl) =>
            params.legacy.resolveVideoAudioFileUrl(videoUrl),
        resolveShareUrl: (url) => params.legacy.resolveShareUrl(url),
    }
}
