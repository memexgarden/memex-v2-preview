import { YoutubeChannelRssError } from './errors.ts'
import {
    buildYoutubeRssFeeds,
    extractChannelIdFromHtml,
    extractChannelMetadataFromHtml,
    extractPlaylistsFromHtml,
    getChannelIdFromUrl,
    getChannelPageUrl,
    getMetadataChannelPageUrl,
    getMetadataChannelPlaylistsUrl,
    isYoutubeHost,
    normalizeInputUrl,
    YOUTUBE_RSS_FEED_URL,
} from './parsers.ts'
import type { YoutubeChannelRssServiceInterface } from './services.ts'
import type {
    ResolveYoutubeChannelRssInput,
    ResolveYoutubeChannelRssOutput,
    YoutubeChannelDirectMatch,
} from './types.ts'

export class YoutubeChannelRssLogic {
    constructor(private readonly service: YoutubeChannelRssServiceInterface) {}

    private getChannelPageHtml(
        inputUrl: URL,
        directMatch: YoutubeChannelDirectMatch | null,
    ): Promise<string | null> {
        if (directMatch) {
            return this.service.fetchOptionalChannelHtml(
                getMetadataChannelPageUrl(directMatch.channelId),
            )
        }
        return this.service.fetchChannelHtml(getChannelPageUrl(inputUrl))
    }

    async execute(
        input: ResolveYoutubeChannelRssInput,
    ): Promise<ResolveYoutubeChannelRssOutput> {
        const inputUrl = normalizeInputUrl(input.url)
        if (!isYoutubeHost(inputUrl.hostname)) {
            throw new YoutubeChannelRssError('Paste a YouTube channel URL.')
        }

        const directMatch = getChannelIdFromUrl(inputUrl)
        const html = await this.getChannelPageHtml(inputUrl, directMatch)
        const channelId =
            directMatch?.channelId ??
            (html ? extractChannelIdFromHtml(html) : null)
        if (!channelId) {
            throw new YoutubeChannelRssError(
                'Could not find a channel ID on that YouTube page.',
            )
        }

        const metadata = extractChannelMetadataFromHtml(html)
        const playlistHtml = await this.service.fetchOptionalChannelHtml(
            getMetadataChannelPlaylistsUrl(channelId),
        )

        return {
            inputUrl: inputUrl.toString(),
            channelId,
            rssFeedUrl: `${YOUTUBE_RSS_FEED_URL}?channel_id=${channelId}`,
            canonicalChannelUrl: getMetadataChannelPageUrl(channelId),
            resolvedFrom: directMatch?.resolvedFrom ?? 'youtube-html',
            feeds: buildYoutubeRssFeeds({
                channelId,
                channelTitle: metadata.channelTitle,
                playlists: extractPlaylistsFromHtml(playlistHtml),
            }),
            ...metadata,
        }
    }
}
