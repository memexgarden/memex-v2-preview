import { YoutubeChannelRssError } from './errors.ts'
import type {
    ResolveYoutubeChannelRssOutput,
    YoutubeChannelDirectMatch,
    YoutubeChannelPlaylist,
    YoutubeRssFeedOutput,
    YoutubeRssFeedType,
} from './types.ts'

const YOUTUBE_CHANNEL_ID_CAPTURE = /(UC[A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/g
const YOUTUBE_CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/
const YOUTUBE_PLAYLIST_ID_PATTERN = /^PL[A-Za-z0-9_-]+$/
const YOUTUBE_LOCKUP_PLAYLIST_CAPTURE =
    /"lockupMetadataViewModel":\{"title":\{"content":"([^"\\]*(?:\\.[^"\\]*)*)"\}[\s\S]{0,5000}?"contentId":"(PL[A-Za-z0-9_-]+)","contentType":"LOCKUP_CONTENT_TYPE_PLAYLIST"/g
const YOUTUBE_GRID_PLAYLIST_CAPTURE =
    /"(?:gridPlaylistRenderer|playlistRenderer)":\{[\s\S]{0,5000}?"playlistId":"(PL[A-Za-z0-9_-]+)"[\s\S]{0,5000}?"title":(?:\{"runs":\[\{"text":"([^"\\]*(?:\\.[^"\\]*)*)"\}\]|\{"simpleText":"([^"\\]*(?:\\.[^"\\]*)*)"\})/g

export const YOUTUBE_RSS_FEED_URL = 'https://www.youtube.com/feeds/videos.xml'

const CHANNEL_PLAYLIST_FEEDS: Array<{
    type: Extract<YoutubeRssFeedType, 'videos' | 'shorts' | 'live'>
    titlePrefix: string
    playlistPrefix: string
}> = [
    { type: 'videos', titlePrefix: 'Videos', playlistPrefix: 'UULF' },
    { type: 'shorts', titlePrefix: 'Shorts', playlistPrefix: 'UUSH' },
    { type: 'live', titlePrefix: 'Live', playlistPrefix: 'UULV' },
]

function isValidYoutubeChannelId(value: string | null | undefined): boolean {
    return YOUTUBE_CHANNEL_ID_PATTERN.test(value?.trim() ?? '')
}

function isValidYoutubePlaylistId(value: string | null | undefined): boolean {
    return YOUTUBE_PLAYLIST_ID_PATTERN.test(value?.trim() ?? '')
}

export function normalizeInputUrl(value: string | undefined): URL {
    const trimmedValue = value?.trim()
    if (!trimmedValue) {
        throw new YoutubeChannelRssError('Missing "url" field')
    }

    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmedValue)
    if (hasScheme && !/^https?:\/\//i.test(trimmedValue)) {
        throw new YoutubeChannelRssError(
            'Paste an HTTP or HTTPS YouTube channel URL.',
        )
    }

    try {
        return new URL(hasScheme ? trimmedValue : `https://${trimmedValue}`)
    } catch {
        throw new YoutubeChannelRssError('Paste a valid YouTube channel URL.')
    }
}

export function isYoutubeHost(hostname: string): boolean {
    const normalizedHostname = hostname.toLowerCase()
    return (
        normalizedHostname === 'youtube.com' ||
        normalizedHostname.endsWith('.youtube.com')
    )
}

function getPathSegments(url: URL): string[] {
    return url.pathname
        .split('/')
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0)
}

export function getChannelIdFromUrl(
    url: URL,
): YoutubeChannelDirectMatch | null {
    const feedChannelId = url.searchParams.get('channel_id')
    if (isValidYoutubeChannelId(feedChannelId)) {
        return {
            channelId: feedChannelId!.trim(),
            resolvedFrom: 'feed-url',
        }
    }

    const [firstSegment, secondSegment] = getPathSegments(url)
    if (firstSegment === 'channel' && isValidYoutubeChannelId(secondSegment)) {
        return {
            channelId: secondSegment.trim(),
            resolvedFrom: 'channel-url',
        }
    }
    return null
}

export function getChannelPageUrl(url: URL): string {
    const [firstSegment, secondSegment] = getPathSegments(url)

    if (firstSegment?.startsWith('@')) {
        return new URL(`/${firstSegment}`, 'https://www.youtube.com').toString()
    }
    if (
        (firstSegment === 'c' || firstSegment === 'user') &&
        secondSegment?.length > 0
    ) {
        return new URL(
            `/${firstSegment}/${secondSegment}`,
            'https://www.youtube.com',
        ).toString()
    }
    if (firstSegment && !['feed', 'feeds', 'watch'].includes(firstSegment)) {
        return new URL(`/${firstSegment}`, 'https://www.youtube.com').toString()
    }
    return url.toString()
}

function getFirstMatch(html: string, pattern: RegExp): string | null {
    const match = pattern.exec(html)
    const candidate = match?.[1]?.trim() ?? null
    return isValidYoutubeChannelId(candidate) ? candidate : null
}

function getMostFrequentChannelId(html: string): string | null {
    const counts = new Map<string, number>()
    for (const match of html.matchAll(YOUTUBE_CHANNEL_ID_CAPTURE)) {
        const channelId = match[1]
        counts.set(channelId, (counts.get(channelId) ?? 0) + 1)
    }
    return (
        [...counts.entries()].sort(
            ([, firstCount], [, secondCount]) => secondCount - firstCount,
        )[0]?.[0] ?? null
    )
}

export function extractChannelIdFromHtml(html: string): string | null {
    const identityCandidates = [
        getFirstMatch(html, /"externalId":"(UC[A-Za-z0-9_-]{22})"/),
        getFirstMatch(html, /"browseId":"(UC[A-Za-z0-9_-]{22})"/),
        getFirstMatch(
            html,
            /<link[^>]+rel=["']canonical["'][^>]+href=["'][^"']*\/channel\/(UC[A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/i,
        ),
        getFirstMatch(
            html,
            /itemprop=["']channelId["'][^>]+content=["'](UC[A-Za-z0-9_-]{22})["']/i,
        ),
    ].filter((channelId): channelId is string => channelId != null)

    return identityCandidates[0] ?? getMostFrequentChannelId(html)
}

function decodeHtmlText(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim()
}

function extractMetaContentFromHtml(
    html: string,
    property: string,
): string | undefined {
    const escapedProperty = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const metaContent =
        new RegExp(
            `<meta[^>]+property=["']${escapedProperty}["'][^>]+content=(["'])([\\s\\S]*?)\\1`,
            'i',
        ).exec(html)?.[2] ??
        new RegExp(
            `<meta[^>]+content=(["'])([\\s\\S]*?)\\1[^>]+property=["']${escapedProperty}["']`,
            'i',
        ).exec(html)?.[2]

    return metaContent ? decodeHtmlText(metaContent) : undefined
}

function extractChannelTitleFromHtml(html: string): string | undefined {
    const ogTitle = extractMetaContentFromHtml(html, 'og:title')
    if (ogTitle) {
        return ogTitle
    }
    const pageTitle = /<title>([^<]+)<\/title>/i.exec(html)?.[1]
    return pageTitle
        ? decodeHtmlText(pageTitle).replace(/\s+-\s+YouTube$/i, '')
        : undefined
}

function extractChannelAvatarUrlFromHtml(html: string): string | undefined {
    const ogImage = extractMetaContentFromHtml(html, 'og:image')
    if (!ogImage) {
        return undefined
    }
    try {
        const avatarUrl = new URL(ogImage)
        return ['http:', 'https:'].includes(avatarUrl.protocol)
            ? avatarUrl.toString()
            : undefined
    } catch {
        return undefined
    }
}

export function extractChannelMetadataFromHtml(
    html: string | null,
): Pick<ResolveYoutubeChannelRssOutput, 'channelTitle' | 'channelAvatarUrl'> {
    if (!html) {
        return {}
    }
    return {
        channelTitle: extractChannelTitleFromHtml(html),
        channelAvatarUrl: extractChannelAvatarUrlFromHtml(html),
    }
}

function decodeYoutubeJsonText(value: string): string {
    try {
        const decodedValue = JSON.parse(`"${value}"`)
        return typeof decodedValue === 'string'
            ? decodeHtmlText(decodedValue)
            : ''
    } catch {
        return decodeHtmlText(
            value
                .replace(/\\u0026/g, '&')
                .replace(/\\"/g, '"')
                .replace(/\\\\/g, '\\'),
        )
    }
}

function addPlaylist(
    playlists: Map<string, YoutubeChannelPlaylist>,
    playlistId: string | undefined,
    title: string | undefined,
): void {
    const trimmedTitle = title?.trim()
    if (
        !isValidYoutubePlaylistId(playlistId) ||
        !trimmedTitle ||
        playlists.has(playlistId!)
    ) {
        return
    }
    playlists.set(playlistId!, { playlistId: playlistId!, title: trimmedTitle })
}

export function extractPlaylistsFromHtml(
    html: string | null,
): YoutubeChannelPlaylist[] {
    if (!html) {
        return []
    }
    const playlists = new Map<string, YoutubeChannelPlaylist>()
    for (const match of html.matchAll(YOUTUBE_LOCKUP_PLAYLIST_CAPTURE)) {
        addPlaylist(playlists, match[2], decodeYoutubeJsonText(match[1]))
    }
    for (const match of html.matchAll(YOUTUBE_GRID_PLAYLIST_CAPTURE)) {
        addPlaylist(
            playlists,
            match[1],
            decodeYoutubeJsonText(match[2] ?? match[3] ?? ''),
        )
    }
    return [...playlists.values()]
}

function buildPlaylistRssFeedUrl(playlistId: string): string {
    return `${YOUTUBE_RSS_FEED_URL}?playlist_id=${playlistId}`
}

export function buildYoutubeRssFeeds(params: {
    channelId: string
    channelTitle?: string
    playlists: YoutubeChannelPlaylist[]
}): YoutubeRssFeedOutput[] {
    const channelLabel = params.channelTitle ?? params.channelId
    const feeds: YoutubeRssFeedOutput[] = [
        {
            type: 'all',
            feedType: 'youtubeChannel',
            title: `All - ${channelLabel}`,
            rssFeedUrl: `${YOUTUBE_RSS_FEED_URL}?channel_id=${params.channelId}`,
            youtubeChannelId: params.channelId,
        },
    ]
    for (const feedConfig of CHANNEL_PLAYLIST_FEEDS) {
        const playlistId = `${feedConfig.playlistPrefix}${params.channelId.replace(/^UC/, '')}`
        feeds.push({
            type: feedConfig.type,
            feedType: 'youtubePlaylist',
            title: `${feedConfig.titlePrefix} - ${channelLabel}`,
            rssFeedUrl: buildPlaylistRssFeedUrl(playlistId),
            youtubeChannelId: params.channelId,
            playlistId,
        })
    }
    for (const playlist of params.playlists) {
        feeds.push({
            type: 'playlist',
            feedType: 'youtubePlaylist',
            title: `Playlist - ${playlist.title}`,
            rssFeedUrl: buildPlaylistRssFeedUrl(playlist.playlistId),
            youtubeChannelId: params.channelId,
            playlistId: playlist.playlistId,
        })
    }
    return feeds
}

export function getMetadataChannelPageUrl(channelId: string): string {
    return `https://www.youtube.com/channel/${channelId}`
}

export function getMetadataChannelPlaylistsUrl(channelId: string): string {
    return `${getMetadataChannelPageUrl(channelId)}/playlists`
}
