import type { YoutubeServiceInterface } from './types'

export class YoutubeService implements YoutubeServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    async fetchChannelAvatar(
        avatarUrl: string,
    ): Promise<{ bytes: Uint8Array; contentType: string }> {
        const response = await this.fetch(avatarUrl)
        if (!response.ok) {
            throw new Error(
                `Failed to fetch channel avatar (status ${response.status})`,
            )
        }

        return {
            bytes: new Uint8Array(await response.arrayBuffer()),
            contentType:
                response.headers
                    .get('content-type')
                    ?.split(';')[0]
                    ?.trim()
                    .toLowerCase() || 'image/jpeg',
        }
    }
}
