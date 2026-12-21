import type {
    BannerMediaEntry,
    RedditComment,
    RedditContentEntity,
    SubredditContentEntity,
} from '@app/common/features/page-interactions/types'
import { normalizeRedditMediaEntries } from '@app/common/features/reddit/utils/media'
import { decodeHTML } from '@app/common/utils/html-utils'
import { SafeOutboundRequestService } from '../../../services/safe-outbound-request-service'
import { sniffRasterImageMimeType } from '~/features/core/utils/raster-image/types'
import type {
    RedditFetchResponse,
    Reddit3RateLimitInfo,
    Reddit3PostResponse,
    FetchRedditPostByUrlResult,
    RedditSubredditInfoResponse,
    FetchSubredditByNameResult,
    RedditRemoteAsset,
    RedditServiceInterface,
    UnsavedRedditContentEntity,
    UnsavedSubredditContentEntity,
} from '../types'

export type {
    RedditFetchResponse,
    Reddit3RateLimitInfo,
    Reddit3PostResponse,
    FetchRedditPostByUrlResult,
    RedditSubredditInfoResponse,
    Reddit60SubredditAboutResponse,
    FetchSubredditByNameResult,
    RedditRemoteAsset,
    RedditServiceInterface,
    UnsavedRedditContentEntity,
    UnsavedSubredditContentEntity,
} from '../types'

const REDDIT_ASSET_MAX_BYTES = 256 * 1024 * 1024
const REDDIT_ASSET_TIMEOUT_MS = 2 * 60 * 1000
const REDDIT_MANIFEST_MAX_BYTES = 2 * 1024 * 1024
const REDDIT_SHARE_URL_FETCH_TIMEOUT_MS = 15_000
const SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE =
    'Reddit social acquisition must be supplied by the configured social-provider adapter'
const REDDIT_SHARE_URL_FETCH_HEADERS = {
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
    'cache-control': 'no-cache',
    pragma: 'no-cache',
    'user-agent':
        'Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)',
}
const VIDEO_THUMBNAIL_PLACEHOLDERS = new Set([
    '',
    'self',
    'default',
    'nsfw',
    'spoiler',
    'image',
])

function sniffRedditVideoMimeType(bytes: Uint8Array): string | null {
    const startsWithBytes = (offset: number, expected: readonly number[]) =>
        expected.every((value, index) => bytes[offset + index] === value)

    if (startsWithBytes(4, [0x66, 0x74, 0x79, 0x70])) return 'video/mp4'
    if (startsWithBytes(0, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm'
    return null
}

export class RedditShareUrlResolutionError extends Error {
    readonly code = 'WEB_FETCH_FAILED'

    constructor(
        message: string,
        public readonly status?: number,
    ) {
        super(message)
        this.name = 'RedditShareUrlResolutionError'
    }
}

function isRedditHostname(hostname: string): boolean {
    return hostname === 'reddit.com' || hostname.endsWith('.reddit.com')
}

function shouldResolveRedditShareUrl(url: string): boolean {
    try {
        const parsed = new URL(url)
        return (
            isRedditHostname(parsed.hostname.toLowerCase()) &&
            /^\/r\/[^/]+\/s\/[^/?#]+\/?$/i.test(parsed.pathname)
        )
    } catch {
        return false
    }
}

function isResolvedRedditPostUrl(url: string): boolean {
    try {
        const parsed = new URL(url)
        return (
            isRedditHostname(parsed.hostname.toLowerCase()) &&
            /^\/r\/[^/]+\/comments\/[^/?#]+(?:\/|$)/i.test(parsed.pathname)
        )
    } catch {
        return false
    }
}

function normalizeRedditShareRedirectLocation(
    location: string | null,
    baseUrl: string,
): string | undefined {
    const trimmedLocation = location?.trim()
    if (!trimmedLocation) {
        return undefined
    }

    try {
        return new URL(trimmedLocation, baseUrl).toString()
    } catch {
        return undefined
    }
}

function parseRateLimitHeader(value: string | null): number | undefined {
    if (!value) {
        return undefined
    }

    const parsed = Number.parseInt(value, 10)
    return Number.isFinite(parsed) ? parsed : undefined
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

function getRedditMediaBaseUrl(
    mediaUrl: string | undefined,
): string | undefined {
    if (!mediaUrl?.trim()) {
        return undefined
    }

    try {
        const parsed = new URL(mediaUrl)
        if (parsed.hostname !== 'v.redd.it') {
            return undefined
        }

        const [mediaId] = parsed.pathname
            .split('/')
            .map((part) => part.trim())
            .filter(Boolean)

        return mediaId ? `${parsed.origin}/${mediaId}` : undefined
    } catch {
        return undefined
    }
}

function parseRedditAudioFileFromDashManifest(params: {
    manifest: string
    manifestUrl: string
}): string | undefined {
    const matches = Array.from(
        params.manifest.matchAll(
            /<BaseURL>\s*([^<]*CMAF_AUDIO_[^<]+)\s*<\/BaseURL>/g,
        ),
    )
    const selectedMatch = matches
        .map((match) => match[1]?.trim())
        .filter((value): value is string => !!value)
        .sort((left, right) => {
            const leftBitrate =
                Number.parseInt(
                    left.match(/CMAF_AUDIO_(\d+)/)?.[1] ?? '0',
                    10,
                ) || 0
            const rightBitrate =
                Number.parseInt(
                    right.match(/CMAF_AUDIO_(\d+)/)?.[1] ?? '0',
                    10,
                ) || 0

            return rightBitrate - leftBitrate
        })[0]

    return selectedMatch
        ? new URL(selectedMatch, params.manifestUrl).toString()
        : undefined
}

function parseRedditAudioFileFromHlsManifest(params: {
    manifest: string
    manifestUrl: string
}): string | undefined {
    const audioMatches = Array.from(
        params.manifest.matchAll(/#EXT-X-MEDIA:.*URI="([^"]+)".*TYPE=AUDIO/g),
    )
    const selectedMatch = audioMatches
        .map((match) => match[1]?.trim())
        .filter((value): value is string => !!value)
        .sort((left, right) => {
            const leftBitrate =
                Number.parseInt(left.match(/AUDIO_(\d+)/)?.[1] ?? '0', 10) || 0
            const rightBitrate =
                Number.parseInt(right.match(/AUDIO_(\d+)/)?.[1] ?? '0', 10) || 0

            return rightBitrate - leftBitrate
        })[0]

    return selectedMatch
        ? new URL(selectedMatch, params.manifestUrl).toString()
        : undefined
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

function normalizeMediaUrl(url: string | undefined): string | undefined {
    if (!url) {
        return undefined
    }

    const normalized = decodeHTML(url).trim()
    return normalized.length > 0 ? normalized : undefined
}

function pushUniqueUrl(urls: string[], url: string): void {
    if (!urls.includes(url)) {
        urls.push(url)
    }
}

function normalizeRedditCommentText(text: unknown): string {
    if (typeof text !== 'string') {
        return ''
    }

    return decodeHTML(text).replace(/\r\n/g, '\n').trim()
}

function mapReddit3Comment(
    comment: Reddit3PostResponse['body']['post_comments'][number],
): RedditComment | null {
    const text = normalizeRedditCommentText(
        comment.content ?? comment.body ?? comment.text,
    )
    if (!text) {
        return null
    }

    const replies = (Array.isArray(comment.replies) ? comment.replies : [])
        .map(mapReddit3Comment)
        .filter((reply): reply is RedditComment => reply != null)
    const score = comment.score ?? comment.up_votes
    const createdUtc = comment.created_utc ?? comment.created

    return {
        id: comment.id,
        author_name: comment.author_name ?? comment.author ?? '[deleted]',
        text,
        ...(typeof score === 'number' && { score }),
        ...(typeof createdUtc === 'number' && { created_utc: createdUtc }),
        replies,
    }
}

export function parseReddit3RateLimitInfo(
    headers: Headers,
): Reddit3RateLimitInfo {
    return {
        requestsLimit: parseRateLimitHeader(
            headers.get('x-ratelimit-requests-limit'),
        ),
        requestsRemaining: parseRateLimitHeader(
            headers.get('x-ratelimit-requests-remaining'),
        ),
        requestsReset: parseRateLimitHeader(
            headers.get('x-ratelimit-requests-reset'),
        ),
    }
}

export function mapReddit3PostToEntity(
    response: Reddit3PostResponse,
): UnsavedRedditContentEntity {
    const post = response.body?.post
    if (!post) {
        throw new Error('Reddit3 post not found or invalid response structure')
    }
    if (!post.id) {
        throw new Error('Reddit3 post response did not include post id')
    }

    const subredditName = firstNonEmptyString(post.subreddit)
    if (!subredditName) {
        throw new Error('Reddit3 post response did not include subreddit name')
    }

    const authorName =
        firstNonEmptyString(post.author, post.author_name) ?? '[deleted]'

    const videoUrl =
        post.secure_media?.reddit_video?.fallback_url ??
        post.media?.reddit_video?.fallback_url
    const videoAudioUrl =
        post.secure_media?.reddit_video?.hls_url ??
        post.media?.reddit_video?.hls_url
    const videoDuration =
        post.secure_media?.reddit_video?.duration ??
        post.media?.reddit_video?.duration
    const directImageUrl = normalizeMediaUrl(
        post.url_overridden_by_dest ?? post.url,
    )
    let previewUrl = normalizeVideoPreviewUrl(post.thumbnail)
    const mediaUrls: string[] = []
    const comments = response.body.post_comments
        .map(mapReddit3Comment)
        .filter((comment): comment is RedditComment => comment != null)
    const totalComments =
        response.meta?.totalComments ?? response.meta?.total_comments

    if (!post.is_self && !post.is_video && isImageLikeUrl(directImageUrl)) {
        pushUniqueUrl(mediaUrls, directImageUrl)
    }

    if (post.preview?.images) {
        post.preview.images.forEach((image, index) => {
            const imageUrl = normalizeMediaUrl(image.source?.url)
            if (!imageUrl) {
                return
            }

            if (videoUrl && index === 0) {
                if (!previewUrl) {
                    previewUrl = imageUrl
                }
            } else if (!videoUrl || imageUrl !== previewUrl) {
                pushUniqueUrl(mediaUrls, imageUrl)
            }
        })
    }

    if (post.media_metadata) {
        for (const media of Object.values(post.media_metadata)) {
            const mediaUrl = normalizeMediaUrl(media.s?.u)
            if (!mediaUrl) {
                continue
            }
            pushUniqueUrl(mediaUrls, mediaUrl)
        }
    }

    const legacyVideos = videoUrl
        ? [
              {
                  url: videoUrl,
                  ...(videoAudioUrl ? { audio_url: videoAudioUrl } : {}),
                  ...(previewUrl && { preview_url: previewUrl }),
                  ...(typeof videoDuration === 'number'
                      ? { duration: videoDuration }
                      : {}),
              },
          ]
        : []
    const media: RedditContentEntity['media'] = normalizeRedditMediaEntries({
        media_urls: mediaUrls,
        videos: legacyVideos,
    })

    return {
        id: `reddit:${subredditName}:${post.id}`,
        type: 'reddit',
        external_id: `reddit:${subredditName}:${post.id}`,
        title: post.title ?? '',
        text: firstNonEmptyString(post.selftext, post.body, post.text) ?? '',
        author_name: authorName,
        author_handle: `u/${authorName}`,
        media,
        permalink: post.permalink ?? `/r/${subredditName}/comments/${post.id}/`,
        subreddit_id: post.subreddit_id,
        subreddit_name: subredditName,
        comment_count:
            typeof totalComments === 'number' ? totalComments : comments.length,
        ...(typeof post.created_utc === 'number'
            ? { published_at: post.created_utc * 1000 }
            : {}),
        comments,
        tag_ids: [],
    }
}

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    return value as Record<string, unknown>
}

function toTrimmedString(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }

    const normalized = decodeHTML(value).trim()
    return normalized.length > 0 ? normalized : undefined
}

function toFiniteNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string') {
        const parsed = Number.parseFloat(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return undefined
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
    for (const value of values) {
        const normalized = toTrimmedString(value)
        if (normalized) {
            return normalized
        }
    }
    return undefined
}

function normalizeSubredditName(name: string): string {
    return name.trim().replace(/^r\//i, '')
}

function toSubredditMedia(params: {
    subredditId: string
    avatarUrl?: string
    bannerUrl?: string
}): NonNullable<SubredditContentEntity['media']> {
    const media: NonNullable<SubredditContentEntity['media']> = []

    if (params.avatarUrl) {
        media.push({
            type: 'avatar',
            asset_id: params.subredditId,
            original_url: params.avatarUrl,
        })
    }
    if (params.bannerUrl) {
        media.push({
            type: 'banner',
            asset_id: params.subredditId,
            original_url: params.bannerUrl,
        } as BannerMediaEntry)
    }

    return media
}

function stripRedditProfileImageQueryString(
    value: string | undefined,
): string | undefined {
    const trimmed = value?.trim()
    if (!trimmed) {
        return undefined
    }

    const normalizedInput = trimmed.startsWith('//')
        ? `https:${trimmed}`
        : trimmed
    try {
        const url = new URL(normalizedInput)
        url.search = ''
        return url.toString()
    } catch {
        return normalizedInput.split('?')[0] || undefined
    }
}

function getSubredditInfoData(
    response: RedditSubredditInfoResponse,
): Record<string, unknown> | null {
    const body = asRecord(response.body)
    const candidates = [
        asRecord(body?.data),
        asRecord(response.data),
        asRecord(response.subreddit),
        asRecord(body?.subreddit),
        body,
    ]

    return (
        candidates.find((candidate) =>
            Boolean(
                candidate &&
                (firstNonEmptyString(
                    candidate.display_name,
                    candidate.displayName,
                    candidate.subreddit_name,
                    candidate.subreddit,
                ) ||
                    firstNonEmptyString(
                        candidate.title,
                        candidate.public_description,
                        candidate.description,
                    )),
            ),
        ) ?? null
    )
}

export function mapSubredditAboutToEntity(
    response: RedditSubredditInfoResponse,
    options?: { subredditName?: string },
): UnsavedSubredditContentEntity {
    const data = getSubredditInfoData(response)
    if (!data) {
        throw new Error(
            'Reddit3 subreddit response did not include subreddit info payload',
        )
    }

    const displayName = firstNonEmptyString(
        data.display_name,
        data.displayName,
        data.display_name_prefixed,
        data.subreddit_name,
        data.subreddit,
        options?.subredditName,
    )
    if (!displayName) {
        throw new Error(
            'Reddit3 subreddit response did not include display_name',
        )
    }

    const subredditName = displayName.replace(/^r\//i, '')
    const subredditId =
        firstNonEmptyString(data.name, data.subreddit_id, data.id) ??
        `t5_${subredditName.toLowerCase()}`
    const title =
        firstNonEmptyString(data.title, data.display_name_prefixed) ??
        subredditName
    const description = firstNonEmptyString(
        data.public_description,
        data.description,
        data.desc,
    )
    const avatarUrl = stripRedditProfileImageQueryString(
        firstNonEmptyString(data.icon_img, data.community_icon),
    )
    const bannerUrl = stripRedditProfileImageQueryString(
        firstNonEmptyString(
            data.banner_background_image,
            data.banner_img,
            data.mobile_banner_image,
            data.header_img,
        ),
    )

    return {
        id: `subreddit:${subredditName.toLowerCase()}`,
        type: 'subreddit',
        external_id: `subreddit:${subredditName.toLowerCase()}`,
        subreddit_id: subredditId,
        subreddit_name: subredditName,
        title,
        ...(description ? { description } : {}),
        ...(toFiniteNumber(data.subscribers) != null
            ? { subscribers: toFiniteNumber(data.subscribers)! }
            : {}),
        ...(toFiniteNumber(data.active_user_count) != null
            ? { active_user_count: toFiniteNumber(data.active_user_count)! }
            : {}),
        url: `https://www.reddit.com/r/${subredditName}/`,
        media: toSubredditMedia({
            subredditId,
            avatarUrl,
            bannerUrl,
        }),
        tag_ids: [],
    }
}

export class RedditService implements RedditServiceInterface {
    private readonly outbound = new SafeOutboundRequestService((input, init) =>
        fetch(input, init),
    )

    async fetchRedditPost(_permalink: string): Promise<RedditFetchResponse> {
        throw new Error(SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE)
    }

    async fetchPostByUrl(_url: string): Promise<FetchRedditPostByUrlResult> {
        throw new Error(SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE)
    }

    async fetchRemoteAsset(sourceUrl: string): Promise<RedditRemoteAsset> {
        const response = await this.outbound.fetchResponse(sourceUrl, {
            allowedProtocols: ['http:', 'https:'],
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
            },
            maxResponseBytes: REDDIT_ASSET_MAX_BYTES,
            timeoutMs: REDDIT_ASSET_TIMEOUT_MS,
        })

        if (!response.ok) {
            throw new Error(
                `Failed to fetch remote Reddit asset (status ${response.status})`,
            )
        }

        const bytes = new Uint8Array(await response.arrayBuffer())
        const contentType =
            sniffRasterImageMimeType(bytes) ?? sniffRedditVideoMimeType(bytes)
        if (!contentType) {
            throw new Error('Remote Reddit asset is not a supported media type')
        }

        return { bytes, contentType }
    }

    async resolveVideoAudioFileUrl(
        videoUrl: string | undefined,
    ): Promise<string | undefined> {
        const mediaBaseUrl = getRedditMediaBaseUrl(videoUrl)
        if (!mediaBaseUrl) {
            return undefined
        }

        for (const [manifestPath, parser] of [
            ['DASHPlaylist.mpd', parseRedditAudioFileFromDashManifest] as const,
            ['HLSPlaylist.m3u8', parseRedditAudioFileFromHlsManifest] as const,
        ]) {
            try {
                const manifestUrl = `${mediaBaseUrl}/${manifestPath}`
                const response = await this.outbound.fetchText(manifestUrl, {
                    allowedProtocols: ['http:', 'https:'],
                    maxResponseBytes: REDDIT_MANIFEST_MAX_BYTES,
                })
                if (response.status < 200 || response.status >= 300) {
                    continue
                }

                const audioFileUrl = parser({
                    manifest: response.body,
                    manifestUrl,
                })
                if (audioFileUrl) {
                    return audioFileUrl
                }
            } catch {
                continue
            }
        }

        return undefined
    }

    async resolveShareUrl(url: string): Promise<string> {
        if (!shouldResolveRedditShareUrl(url)) {
            return url
        }

        const resolveFromManualRedirect = async (): Promise<
            string | undefined
        > => {
            const abortController = new AbortController()
            const timeout = setTimeout(
                () => abortController.abort(),
                REDDIT_SHARE_URL_FETCH_TIMEOUT_MS,
            )

            try {
                const response = await fetch(url, {
                    method: 'GET',
                    redirect: 'manual',
                    headers: REDDIT_SHARE_URL_FETCH_HEADERS,
                    signal: abortController.signal,
                })
                const resolvedUrl = normalizeRedditShareRedirectLocation(
                    response.headers.get('location'),
                    url,
                )

                return resolvedUrl && isResolvedRedditPostUrl(resolvedUrl)
                    ? resolvedUrl
                    : undefined
            } finally {
                clearTimeout(timeout)
            }
        }

        try {
            const abortController = new AbortController()
            const timeout = setTimeout(
                () => abortController.abort(),
                REDDIT_SHARE_URL_FETCH_TIMEOUT_MS,
            )
            let response: Response

            try {
                response = await fetch(url, {
                    method: 'GET',
                    redirect: 'follow',
                    headers: REDDIT_SHARE_URL_FETCH_HEADERS,
                    signal: abortController.signal,
                })
            } finally {
                clearTimeout(timeout)
            }

            const resolvedUrl = response.url?.trim()

            if (resolvedUrl && isResolvedRedditPostUrl(resolvedUrl)) {
                return resolvedUrl
            }

            if (!resolvedUrl || shouldResolveRedditShareUrl(resolvedUrl)) {
                const manuallyResolvedUrl = await resolveFromManualRedirect()
                if (manuallyResolvedUrl) {
                    return manuallyResolvedUrl
                }
            }

            throw new RedditShareUrlResolutionError(
                `Reddit share URL did not resolve to a post URL: ${url}`,
                response.status,
            )
        } catch (error) {
            if (error instanceof RedditShareUrlResolutionError) {
                throw error
            }
            throw new RedditShareUrlResolutionError(
                `Failed to resolve Reddit share URL: ${error instanceof Error ? error.message : String(error)}`,
            )
        }
    }

    async fetchSubredditByName(
        _name: string,
    ): Promise<FetchSubredditByNameResult> {
        throw new Error(SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE)
    }
}
