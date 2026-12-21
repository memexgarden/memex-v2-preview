import { YoutubeChannelRssError } from './errors.ts'

export class YoutubeChannelRssServiceError extends YoutubeChannelRssError {}

export interface YoutubeChannelRssServiceInterface {
    fetchChannelHtml(channelPageUrl: string): Promise<string>
    fetchOptionalChannelHtml(channelPageUrl: string): Promise<string | null>
}

export class YoutubeChannelRssService implements YoutubeChannelRssServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    async fetchChannelHtml(channelPageUrl: string): Promise<string> {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 12_000)

        try {
            const response = await this.fetch(channelPageUrl, {
                redirect: 'follow',
                signal: controller.signal,
                headers: {
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                    'User-Agent': 'Memex YouTube RSS Feed Generator/1.0',
                },
            })
            if (!response.ok) {
                throw new YoutubeChannelRssServiceError(
                    `YouTube returned ${response.status} for that channel URL.`,
                    400,
                )
            }

            return await response.text()
        } catch (error) {
            if (error instanceof YoutubeChannelRssServiceError) {
                throw error
            }

            throw new YoutubeChannelRssServiceError(
                'Could not fetch that YouTube channel page. Try a /channel/UC... URL if you have it.',
                502,
            )
        } finally {
            clearTimeout(timeout)
        }
    }

    async fetchOptionalChannelHtml(
        channelPageUrl: string,
    ): Promise<string | null> {
        try {
            return await this.fetchChannelHtml(channelPageUrl)
        } catch {
            return null
        }
    }
}
