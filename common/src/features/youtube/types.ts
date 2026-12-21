import type { YoutubeVideoLikeContentEntity } from '../page-interactions/types'

export interface TranscriptSegment {
    text: string
    start: number
    offset: number
    duration: number
    speakerId?: string
}

export interface YoutubeVideoImage {
    url: string
    width?: number
    height?: number
}

export interface YoutubeVideoInfo {
    id: string
    title: string
    length_seconds: string
    channel_title: string
    channel_id: string
    description: string
    publish_date: string
    thumbnail_url?: string
    channel_thumbnail?: YoutubeVideoImage[]
    video_url?: string
    audio_url?: string
}

export interface YoutubeAudioStream {
    url: string
    durationSeconds: number | null
}

export interface FetchTranscriptInput {
    videoId: string
    language: string
    // 'audio' transcribes the video's audio for videos without captions and
    // charges the user for it.
    source?: 'captions' | 'audio'
}

export interface FetchTranscriptOutput {
    entityId: string
    entity: YoutubeVideoLikeContentEntity
    transcript: TranscriptSegment[]
    // 'unavailable': YouTube has no captions for the video, so the
    // transcript is empty until the user generates one from the audio.
    transcriptStatus: 'available' | 'unavailable'
    success: boolean
}
