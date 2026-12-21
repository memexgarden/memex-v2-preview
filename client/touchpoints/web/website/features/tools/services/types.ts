export interface YoutubeFeedResolverServiceInterface {
    resolve(params: {
        endpoint: string
        channelUrl: string
        signal?: AbortSignal
    }): Promise<Response>
}
