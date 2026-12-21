import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import { getFunctionsUrl } from '@/setup/database-client'
import type { YoutubeFeedResolverServiceInterface } from '../../services/types'
import type { ClipboardServiceInterface } from '@/services/clipboard'

export type YoutubeRssFeedType =
    | 'all'
    | 'videos'
    | 'shorts'
    | 'live'
    | 'playlist'

export type YoutubeRssFeedKind = 'youtubeChannel' | 'youtubePlaylist'

export type YoutubeRssFeedEntry = {
    type: YoutubeRssFeedType
    feedType?: YoutubeRssFeedKind
    title: string
    rssFeedUrl: string
    youtubeChannelId?: string
    playlistId?: string
}

export type YoutubeRssFeedResult = {
    inputUrl: string
    channelId: string
    rssFeedUrl: string
    canonicalChannelUrl: string
    resolvedFrom: 'channel-url' | 'feed-url' | 'youtube-html'
    feeds: YoutubeRssFeedEntry[]
    channelTitle?: string
    channelAvatarUrl?: string
}

const RESOLVE_YOUTUBE_CHANNEL_RSS_FUNCTION = 'resolve-youtube-channel-rss'
const YOUTUBE_RSS_FEED_TYPES: YoutubeRssFeedType[] = [
    'all',
    'videos',
    'shorts',
    'live',
    'playlist',
]

function getResolverFunctionUrl(): string {
    const functionsUrl = getFunctionsUrl().trim().replace(/\/+$/g, '')
    return `${functionsUrl}/${RESOLVE_YOUTUBE_CHANNEL_RSS_FUNCTION}`
}

async function readResolverError(response: Response): Promise<string> {
    const text = await response.text().catch(() => '')
    if (!text) {
        return `The resolver returned ${response.status}.`
    }

    try {
        const data = JSON.parse(text) as { error?: unknown; message?: unknown }
        const message = data.error ?? data.message
        return typeof message === 'string' && message.trim().length > 0
            ? message
            : text
    } catch {
        return text
    }
}

function isYoutubeRssFeedType(value: unknown): value is YoutubeRssFeedType {
    return (
        typeof value === 'string' &&
        YOUTUBE_RSS_FEED_TYPES.includes(value as YoutubeRssFeedType)
    )
}

function normalizeResolverFeeds(
    result: Partial<YoutubeRssFeedResult>,
): YoutubeRssFeedEntry[] {
    const rawFeeds: unknown[] = Array.isArray(result.feeds) ? result.feeds : []
    const feeds =
        rawFeeds.length > 0
            ? rawFeeds
                  .filter(
                      (feed): feed is Record<string, unknown> =>
                          feed != null && typeof feed === 'object',
                  )
                  .filter(
                      (feed) =>
                          isYoutubeRssFeedType(feed.type) &&
                          typeof feed.title === 'string' &&
                          typeof feed.rssFeedUrl === 'string',
                  )
                  .map((feed) => ({
                      type: feed.type as YoutubeRssFeedType,
                      feedType: normalizeYoutubeRssFeedKind(feed.feedType),
                      title: feed.title as string,
                      rssFeedUrl: feed.rssFeedUrl as string,
                      youtubeChannelId:
                          typeof feed.youtubeChannelId === 'string'
                              ? feed.youtubeChannelId
                              : undefined,
                      playlistId:
                          typeof feed.playlistId === 'string'
                              ? feed.playlistId
                              : undefined,
                  }))
            : []

    if (feeds.length > 0) {
        return feeds
    }

    return [
        {
            type: 'all',
            feedType: 'youtubeChannel',
            title: result.channelTitle
                ? `All - ${result.channelTitle}`
                : 'All channel videos',
            rssFeedUrl: result.rssFeedUrl!,
            youtubeChannelId: result.channelId,
        },
    ]
}

function normalizeYoutubeRssFeedKind(
    value: unknown,
): YoutubeRssFeedKind | undefined {
    return value === 'youtubeChannel' || value === 'youtubePlaylist'
        ? value
        : undefined
}

function normalizeResolverResult(value: unknown): YoutubeRssFeedResult {
    if (!value || typeof value !== 'object') {
        throw new Error('The resolver returned an invalid response.')
    }

    const result = value as Partial<YoutubeRssFeedResult>
    if (
        typeof result.channelId !== 'string' ||
        typeof result.rssFeedUrl !== 'string' ||
        typeof result.canonicalChannelUrl !== 'string' ||
        typeof result.inputUrl !== 'string'
    ) {
        throw new Error('The resolver returned an incomplete response.')
    }

    return {
        inputUrl: result.inputUrl,
        channelId: result.channelId,
        rssFeedUrl: result.rssFeedUrl,
        canonicalChannelUrl: result.canonicalChannelUrl,
        resolvedFrom: result.resolvedFrom ?? 'youtube-html',
        feeds: normalizeResolverFeeds(result),
        channelTitle: result.channelTitle,
        channelAvatarUrl: result.channelAvatarUrl,
    }
}

export interface YoutubeRssFeedToolLandingLogicDependencies {
    resolver: YoutubeFeedResolverServiceInterface
    clipboard: ClipboardServiceInterface
}

export interface YoutubeRssFeedToolLandingLogicState {
    value: string
    result: YoutubeRssFeedResult | null
    resolveError: string | null
    resolveState: TaskState
    copyState: TaskState
    copyError: string | null
    copiedFeedUrl: string | null
}

export class YoutubeRssFeedToolLandingLogic extends Logic<
    { initialInputs: YoutubeRssFeedToolLandingLogicDependencies },
    YoutubeRssFeedToolLandingLogicState
> {
    private resolveRequestOwner = this.signal
    private resolveRequest = new LatestRequest(this.resolveRequestOwner)

    constructor(
        deps: object & {
            initialInputs: YoutubeRssFeedToolLandingLogicDependencies
        },
    ) {
        super({
            deps,

            initialState: {
                value: 'https://www.youtube.com/@Maxinomics',
                result: null,
                resolveError: null,
                resolveState: 'pristine',
                copyState: 'pristine',
                copyError: null,
                copiedFeedUrl: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const owner = this.signal
        if (owner !== this.resolveRequestOwner) {
            this.resolveRequestOwner = owner
            this.resolveRequest = new LatestRequest(owner)
            if (this.state.resolveState === 'running') {
                this.setState({ resolveState: 'pristine' })
            }
        }
    }

    setValue = (value: string): void => {
        this.setState({
            value,
            copyError: null,
            copiedFeedUrl: null,
            ...(this.state.resolveError ? { resolveError: null } : {}),
        })
    }

    submit = async (): Promise<void> => {
        const signal = this.resolveRequest.start()
        this.setState({ copyError: null })
        const channelUrl = this.state.value.trim()
        if (!channelUrl) {
            this.setState({
                resolveError: 'Paste a YouTube channel URL.',
                resolveState: 'error',
                result: null,
            })
            return
        }

        this.setState({
            resolveState: 'running',
            resolveError: null,
            copiedFeedUrl: null,
        })

        try {
            const response = await this.currentInputs.resolver.resolve({
                endpoint: getResolverFunctionUrl(),
                channelUrl,
                signal,
            })

            if (signal.aborted) return
            if (!response.ok) {
                throw new Error(await readResolverError(response))
            }

            const result = normalizeResolverResult(await response.json())
            if (!signal.aborted)
                this.setState({ result, resolveState: 'success' })
        } catch (resolverError) {
            const message =
                resolverError instanceof Error
                    ? resolverError.message
                    : 'Could not generate an RSS feed URL.'
            if (!signal.aborted)
                this.setState({
                    result: null,
                    resolveState: 'error',
                    resolveError: message,
                })
        }
    }

    copyFeedUrl = async (feedUrl: string): Promise<void> => {
        if (!feedUrl) {
            return
        }

        if (!this.currentInputs.clipboard.isTextWriteAvailable()) {
            this.setState({
                copyError: 'Copy is not available in this browser.',
            })
            return
        }

        await this.executeTask('copy', async () => {
            try {
                await this.currentInputs.clipboard.copyText(feedUrl)
                this.setState({ copiedFeedUrl: feedUrl, resolveError: null })
            } catch {
                throw new Error(
                    'Copy permission was denied. Select the feed URL to copy it.',
                )
            }
        })
    }
}
