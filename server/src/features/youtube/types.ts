import type {
    TranscriptSegment,
    YoutubeAudioStream,
    YoutubeVideoInfo,
} from '@app/common/features/youtube/types'

interface YoutubeApiImage {
    url: string
    width?: number
    height?: number
}

export interface YoutubeChannelInfo {
    id: string
    title?: string
    description?: string
    channelHandle?: string
    country?: string
    avatarUrl?: string
    avatar?: YoutubeApiImage[]
    banner?: YoutubeApiImage[]
    videosCount?: number
    subscriberCount?: number
}

export interface YoutubeChannelVideo {
    videoId: string
    title?: string
    description?: string
    thumbnailUrl?: string
    publishedAt?: string
    publishedText?: string
}

export interface YoutubeChannelVideoPage {
    videos: YoutubeChannelVideo[]
    nextPageToken?: string
}

export interface YoutubeChannelVideoPageFetchOptions {
    pageToken?: string
}

export interface YoutubeTranscriptServiceInterface {
    fetchVideoInfo(videoId: string): Promise<YoutubeVideoInfo>
    fetchTranscript(
        videoId: string,
        language: string,
    ): Promise<TranscriptSegment[]>
    // Short-lived stream link, used once to transcribe the audio; never store it.
    fetchAudio?(videoId: string): Promise<YoutubeAudioStream>
}

export interface YoutubeChannelServiceInterface {
    fetchChannelInfo(channelId: string): Promise<YoutubeChannelInfo>
    searchChannels(query: string): Promise<YoutubeChannelInfo[]>
    fetchChannelVideoPage?(
        channelId: string,
        options?: YoutubeChannelVideoPageFetchOptions,
    ): Promise<YoutubeChannelVideoPage>
    fetchChannelVideos(
        channelId: string,
        options?: YoutubeChannelVideosFetchOptions,
    ): Promise<YoutubeChannelVideo[]>
}

export interface YoutubeChannelVideosFetchOptions {
    limit?: number
    publishedAfter?: string
}

export type EnrichYoutubeContentInput = {
    entity_id?: string
    reason?: string
    waitForEnrichment?: boolean
    skipBilling?: boolean
    processingRequestId?: string
}

export interface SummarizeYoutubeTranscriptInput {
    transcript: TranscriptSegment[]
    description?: string
    entityId?: string
    youtubeId?: string
    userId?: string | null
    /** Awaited after a failed summary has been reported. */
    onSummaryError?: (error: unknown) => Promise<void>
}
