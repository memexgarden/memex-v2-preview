import type { YoutubeFeedResolverServiceInterface } from './types'

export class YoutubeFeedResolverService implements YoutubeFeedResolverServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    resolve(params: {
        endpoint: string
        channelUrl: string
        signal?: AbortSignal
    }): Promise<Response> {
        return this.fetch(params.endpoint, {
            method: 'POST',
            signal: params.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: params.channelUrl }),
        })
    }
}
