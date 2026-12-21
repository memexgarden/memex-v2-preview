export type {
    YoutubeChannelInfo,
    YoutubeChannelVideo,
    YoutubeChannelVideoPage,
    YoutubeChannelVideoPageFetchOptions,
    YoutubeTranscriptServiceInterface,
    YoutubeChannelServiceInterface,
    YoutubeChannelVideosFetchOptions,
} from '../types'

export interface YoutubeServiceInterface {
    fetchChannelAvatar(
        avatarUrl: string,
    ): Promise<{ bytes: Uint8Array; contentType: string }>
}
