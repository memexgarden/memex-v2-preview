import { isHostOnDomain, parseUrlWithDefaultHttps } from './url-host'

export const extractYoutubeIdFromUrl = (url: string): string | undefined => {
    try {
        const trimmedUrl = url.trim()
        const urlWithProtocol = /^(?:\w+:)?\/\//.test(trimmedUrl)
            ? trimmedUrl.replace(/^\/\//, 'https://')
            : `https://${trimmedUrl}`

        const urlObj = new URL(urlWithProtocol)
        const hostname = urlObj.hostname.toLowerCase().replace(/^www\./, '')
        const pathSegments = urlObj.pathname
            .split('/')
            .map((segment) => segment.trim())
            .filter((segment) => segment.length > 0)

        if (hostname === 'youtu.be') {
            return pathSegments[0]
        }

        if (hostname !== 'youtube.com' && !hostname.endsWith('.youtube.com')) {
            return undefined
        }

        const watchVideoId = urlObj.searchParams.get('v')?.trim()
        if (watchVideoId) {
            return watchVideoId
        }

        const pathVideoPrefixes = new Set(['embed', 'live', 'shorts', 'v'])
        if (pathVideoPrefixes.has(pathSegments[0] ?? '')) {
            return pathSegments[1]
        }

        return undefined
    } catch {
        return undefined
    }
}

export const isYoutubeShortsUrl = (url: string): boolean => {
    try {
        const trimmedUrl = url.trim()
        const urlWithProtocol = /^(?:\w+:)?\/\//.test(trimmedUrl)
            ? trimmedUrl.replace(/^\/\//, 'https://')
            : `https://${trimmedUrl}`

        const urlObj = new URL(urlWithProtocol)
        const hostname = urlObj.hostname.toLowerCase().replace(/^www\./, '')
        if (hostname !== 'youtube.com' && !hostname.endsWith('.youtube.com')) {
            return false
        }

        const firstPathSegment = urlObj.pathname
            .split('/')
            .map((segment) => segment.trim())
            .filter((segment) => segment.length > 0)[0]

        return (
            firstPathSegment === 'shorts' &&
            Boolean(extractYoutubeIdFromUrl(url))
        )
    } catch {
        return false
    }
}

const YOUTUBE_CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{20,}$/
const YOUTUBE_HANDLE_PATTERN = /^@[A-Za-z0-9._-]+$/
const YOUTUBE_PLAYLIST_ID_PATTERN = /^[A-Za-z0-9_-]{2,}$/
const YOUTUBE_VIDEOS_PLAYLIST_PREFIX = 'UULF'
const YOUTUBE_SHORTS_PLAYLIST_PREFIX = 'UUSH'

export type YoutubePlaylistUrlKind = 'playlist' | 'videos' | 'shorts'

export type YoutubePlaylistUrlInfo = {
    playlistId: string
    kind: YoutubePlaylistUrlKind
    channelId?: string
}

export const extractYoutubeChannelIdFromUrl = (
    url: string,
): string | undefined => {
    const trimmed = url.trim()
    if (YOUTUBE_CHANNEL_ID_PATTERN.test(trimmed)) {
        return trimmed
    }

    try {
        const urlObj = new URL(url)
        if (!isHostOnDomain(urlObj.hostname, 'youtube.com')) {
            return undefined
        }
        const pathSegments = urlObj.pathname
            .split('/')
            .map((segment) => segment.trim())
            .filter((segment) => segment.length > 0)

        const feedChannelId = urlObj.searchParams.get('channel_id')?.trim()
        if (
            pathSegments[0] === 'feeds' &&
            pathSegments[1] === 'videos.xml' &&
            feedChannelId &&
            YOUTUBE_CHANNEL_ID_PATTERN.test(feedChannelId)
        ) {
            return feedChannelId
        }

        return pathSegments[0] === 'channel' &&
            pathSegments[1] &&
            YOUTUBE_CHANNEL_ID_PATTERN.test(pathSegments[1])
            ? pathSegments[1]
            : undefined
    } catch {
        return undefined
    }
}

export const extractYoutubeChannelIdentifierFromUrl = (
    url: string,
): string | undefined => {
    const trimmed = url.trim()
    const channelId = extractYoutubeChannelIdFromUrl(trimmed)
    if (channelId) {
        return channelId
    }
    if (YOUTUBE_HANDLE_PATTERN.test(trimmed)) {
        return trimmed
    }

    try {
        const urlObj = new URL(trimmed)
        if (!isHostOnDomain(urlObj.hostname, 'youtube.com')) {
            return undefined
        }

        const [firstSegment] = urlObj.pathname
            .split('/')
            .map((segment) => segment.trim())
            .filter((segment) => segment.length > 0)

        return firstSegment && YOUTUBE_HANDLE_PATTERN.test(firstSegment)
            ? firstSegment
            : undefined
    } catch {
        return undefined
    }
}

export const extractYoutubePlaylistIdFromUrl = (
    url: string,
): string | undefined => {
    const trimmed = url.trim()
    if (
        YOUTUBE_PLAYLIST_ID_PATTERN.test(trimmed) &&
        !YOUTUBE_CHANNEL_ID_PATTERN.test(trimmed)
    ) {
        return trimmed
    }

    try {
        const urlObj = new URL(
            /^(?:\w+:)?\/\//.test(trimmed)
                ? trimmed.replace(/^\/\//, 'https://')
                : `https://${trimmed}`,
        )
        const hostname = urlObj.hostname.toLowerCase().replace(/^www\./, '')
        if (hostname !== 'youtube.com' && !hostname.endsWith('.youtube.com')) {
            return undefined
        }

        const playlistId =
            urlObj.searchParams.get('playlist_id')?.trim() ??
            urlObj.searchParams.get('list')?.trim()
        return playlistId && YOUTUBE_PLAYLIST_ID_PATTERN.test(playlistId)
            ? playlistId
            : undefined
    } catch {
        return undefined
    }
}

export const getYoutubePlaylistKindFromId = (
    playlistId: string,
): YoutubePlaylistUrlKind => {
    if (playlistId.startsWith(YOUTUBE_VIDEOS_PLAYLIST_PREFIX)) {
        return 'videos'
    }
    if (playlistId.startsWith(YOUTUBE_SHORTS_PLAYLIST_PREFIX)) {
        return 'shorts'
    }
    return 'playlist'
}

export const getYoutubeChannelIdFromPlaylistId = (
    playlistId: string,
): string | undefined => {
    if (
        !playlistId.startsWith(YOUTUBE_VIDEOS_PLAYLIST_PREFIX) &&
        !playlistId.startsWith(YOUTUBE_SHORTS_PLAYLIST_PREFIX)
    ) {
        return undefined
    }

    const channelSuffix = playlistId.slice(4)
    const channelId = `UC${channelSuffix}`
    return YOUTUBE_CHANNEL_ID_PATTERN.test(channelId) ? channelId : undefined
}

export const parseYoutubePlaylistUrl = (
    url: string,
): YoutubePlaylistUrlInfo | undefined => {
    const playlistId = extractYoutubePlaylistIdFromUrl(url)
    if (!playlistId) {
        return undefined
    }

    return {
        playlistId,
        kind: getYoutubePlaylistKindFromId(playlistId),
        channelId: getYoutubeChannelIdFromPlaylistId(playlistId),
    }
}

export const YOUTUBE_URLS = ['youtube.com/', 'youtu.be/']

export const isUrlYTVideo = (url?: string): boolean => {
    if (!url?.length) {
        return false
    }
    const hostname = parseUrlWithDefaultHttps(url)?.hostname
    if (!hostname) {
        return false
    }
    const isLongUrl =
        isHostOnDomain(hostname, 'youtube.com') && url.includes(YOUTUBE_URLS[0])
    const isShortUrl =
        isHostOnDomain(hostname, 'youtu.be') && url.includes(YOUTUBE_URLS[1])

    return isLongUrl || isShortUrl
}

export const VIDEO_PROVIDER_URLS = [
    'odysee.com/',
    'bitchute.com/',
    'crowdbunker.com/',
    'dailymotion.com/',
    'vimeo.com/',
]

export const isSupportedVideoDomain = (url: string): boolean => {
    return VIDEO_PROVIDER_URLS.some((domain) => url.startsWith(domain))
}

export const isUrlMemexSupportedVideo = (url: string): boolean => {
    return isUrlYTVideo(url) || isSupportedVideoDomain(url)
}

export function buildInlineYoutubeEmbedUrl(params: {
    youtubeId: string
    startTime: number
    autoplay?: boolean
}): string {
    const searchParams = new URLSearchParams({
        start: String(Math.max(0, Math.floor(params.startTime))),
        playsinline: '1',
        rel: '0',
    })
    if (params.autoplay) {
        searchParams.set('autoplay', '1')
    }
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(params.youtubeId)}?${searchParams.toString()}`
}
