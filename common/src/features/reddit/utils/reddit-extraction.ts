import type {
    RedditComment,
    RedditContentEntity,
} from '@app/common/features/page-interactions/types'
import { normalizeRedditMediaEntries } from './media'
import { parseRedditUrl } from './reddit-url'
import { decodeHTML } from '@app/common/utils/html-utils'

export interface RedditPost {
    id: string
    subreddit: string
    title: string
    selftext: string
    author: string
    permalink: string
    subreddit_id: string
    url: string
    url_overridden_by_dest?: string
    thumbnail?: string
    is_self?: boolean
    is_video?: boolean
    num_comments?: number
    sr_detail?: {
        icon_img?: string
        community_icon?: string
    }
    preview?: {
        images?: Array<{
            source?: {
                url: string
            }
        }>
    }
    media?: {
        type?: string
        oembed?: {
            thumbnail_url?: string
        }
        reddit_video?: {
            fallback_url: string
            hls_url?: string
            dash_url?: string
            duration?: number
        }
    }
    secure_media?: {
        type?: string
        oembed?: {
            thumbnail_url?: string
        }
        reddit_video?: {
            fallback_url: string
            hls_url?: string
            dash_url?: string
            duration?: number
        }
    }
    media_metadata?: Record<
        string,
        {
            s?: {
                u: string
            }
        }
    >
}

const VIDEO_THUMBNAIL_PLACEHOLDERS = new Set([
    '',
    'self',
    'default',
    'nsfw',
    'spoiler',
    'image',
])

type RedditNativeCommentData = {
    id?: string
    author?: string
    body?: string
    score?: number
    created_utc?: number
    replies?: RedditNativeCommentListing | ''
}

type RedditNativeCommentChild = {
    kind?: string
    data?: RedditNativeCommentData
}

type RedditNativeCommentListing = {
    data?: {
        children?: RedditNativeCommentChild[]
    }
}

export interface RedditResponse {
    data: {
        children: Array<{
            data: RedditPost
        }>
    }
}

function normalizeRedditCommentText(text: unknown): string {
    if (typeof text !== 'string') {
        return ''
    }

    return decodeHTML(text).replace(/\r\n/g, '\n').trim()
}

function normalizeNativeRedditComment(
    child: RedditNativeCommentChild,
): RedditComment | null {
    if (child.kind !== 't1' || !child.data?.id) {
        return null
    }

    const text = normalizeRedditCommentText(child.data.body)
    if (!text) {
        return null
    }

    const replies = extractNativeRedditComments(child.data.replies)

    return {
        id: child.data.id,
        author_name: child.data.author ?? '[deleted]',
        text,
        ...(typeof child.data.score === 'number' && {
            score: child.data.score,
        }),
        ...(typeof child.data.created_utc === 'number' && {
            created_utc: child.data.created_utc,
        }),
        replies,
    }
}

function extractNativeRedditComments(
    listing: RedditNativeCommentListing | '' | undefined,
): RedditComment[] {
    if (!listing) {
        return []
    }

    return (listing.data?.children ?? [])
        .map(normalizeNativeRedditComment)
        .filter((comment): comment is RedditComment => comment != null)
}

function normalizeVideoPreviewUrl(thumbnail?: string): string | undefined {
    if (!thumbnail) {
        return undefined
    }

    const normalized = thumbnail.trim()
    if (!normalized || VIDEO_THUMBNAIL_PLACEHOLDERS.has(normalized)) {
        return undefined
    }

    return normalized
}

function isImageLikeUrl(url: string | undefined): url is string {
    if (!url?.trim()) {
        return false
    }

    try {
        const parsed = new URL(url)
        if (
            parsed.hostname === 'i.redd.it' ||
            parsed.hostname === 'preview.redd.it'
        ) {
            return true
        }

        return /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(parsed.pathname)
    } catch {
        return false
    }
}

function pushUniqueUrl(urls: string[], url: string) {
    if (!urls.includes(url)) {
        urls.push(url)
    }
}

export function flattenRedditCommentsText(comments: unknown): string {
    if (!Array.isArray(comments)) {
        return ''
    }

    const visit = (nodes: unknown[]): string[] =>
        nodes.flatMap((node) => {
            if (!node || typeof node !== 'object' || Array.isArray(node)) {
                return []
            }

            const comment = node as {
                author_name?: unknown
                text?: unknown
                replies?: unknown
            }
            const author =
                typeof comment.author_name === 'string'
                    ? comment.author_name.trim()
                    : ''
            const text =
                typeof comment.text === 'string' ? comment.text.trim() : ''
            const current =
                author && text ? `${author}: ${text}` : author || text

            const replies = Array.isArray(comment.replies)
                ? visit(comment.replies)
                : []

            return current ? [current, ...replies] : replies
        })

    return visit(comments).join('\n').trim()
}

export function extractRedditEntityFromResponse(
    data: RedditResponse[],
): Omit<RedditContentEntity, 'created_at' | 'updated_at'> {
    // Reddit JSON returns an array. The first element contains the post details.
    const post = data?.[0]?.data?.children?.[0]?.data
    if (!post) {
        throw new Error('Reddit post not found or invalid response structure')
    }

    const mediaUrls: string[] = []
    const videos: {
        url: string
        audio_url?: string
        preview_url?: string
        duration?: number
    }[] = []
    const directImageUrl = post.url_overridden_by_dest ?? post.url

    const mediaPath = post.media ?? post.secure_media
    if (mediaPath?.reddit_video?.fallback_url) {
        videos.push({
            url: mediaPath.reddit_video.fallback_url,
            ...(mediaPath.reddit_video.hls_url
                ? { audio_url: mediaPath.reddit_video.hls_url }
                : {}),
            preview_url: normalizeVideoPreviewUrl(post.thumbnail),
            ...(typeof mediaPath.reddit_video.duration === 'number'
                ? { duration: mediaPath.reddit_video.duration }
                : {}),
        })
    }

    if (post.media?.type === 'youtube.com') {
        videos.push({
            url: post.url,
            preview_url: post.media.oembed?.thumbnail_url,
        })
    }

    if (post.preview?.images) {
        post.preview.images.forEach((img, index) => {
            if (img.source?.url) {
                const url = img.source.url.replace(/&amp;/g, '&')
                // If we have a video and this is the first preview image, assume it's the video preview
                if (videos.length > 0 && index === 0) {
                    videos[0].preview_url = url
                } else if (!videos.some((v) => v.preview_url === url)) {
                    pushUniqueUrl(mediaUrls, url)
                }
            }
        })
    }

    // Extract single image posts that only expose the destination URL.
    if (!post.is_self && !post.is_video && isImageLikeUrl(directImageUrl)) {
        pushUniqueUrl(mediaUrls, directImageUrl)
    }

    if (post?.media_metadata) {
        Object.values(post.media_metadata).forEach((meta) => {
            if (meta.s?.u) {
                pushUniqueUrl(mediaUrls, meta.s.u.replace(/&amp;/g, '&'))
            }
        })
    }

    const comments = extractNativeRedditComments(
        (data?.[1] as RedditNativeCommentListing | undefined) ?? undefined,
    )
    const media: RedditContentEntity['media'] = normalizeRedditMediaEntries({
        media_urls: mediaUrls,
        videos,
    })

    return {
        id: `reddit:${post.subreddit}:${post.id}`,
        type: 'reddit',
        title: post.title,
        text: post.selftext || '',
        author_name: post.author,
        author_handle: `u/${post.author}`,
        subreddit_favicon_url:
            (
                post.sr_detail?.icon_img ||
                post.sr_detail?.community_icon ||
                ''
            ).split('?')[0] || '',
        media,
        permalink: post.permalink,
        subreddit_id: post.subreddit_id,
        subreddit_name: post.subreddit,
        comment_count:
            typeof post.num_comments === 'number'
                ? post.num_comments
                : comments.length,
        comments,
        tag_ids: [],
    }
}

export function getRedditPermalinkFromUrl(url: string): string {
    const post = parseRedditUrl(url)
    return post ? `/r/${post.subreddit}/comments/${post.postId}` : ''
}

export { parseRedditUrl, parseSubredditUrl } from './reddit-url'

export function isRedditPost(url: string): boolean {
    return getRedditPermalinkFromUrl(url) !== ''
}
