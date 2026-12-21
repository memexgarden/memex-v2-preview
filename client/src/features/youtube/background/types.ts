import { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { RpcCallOptions } from '@/features/web-extension-rpc/types'
import type {
    FetchTranscriptOutput,
    TranscriptSegment,
} from '@app/common/features/youtube/types'
import type { YoutubeVideoLikeContentEntity } from '@app/common/features/page-interactions/types'

export type YoutubeTranscriptBackgroundEvent = {
    type: 'fetchTranscript'
    transcript: TranscriptSegment[]
}

export type FetchTranscriptResult = {
    entityId: string
    entity: YoutubeVideoLikeContentEntity
    transcript: TranscriptSegment[]
    transcriptStatus: FetchTranscriptOutput['transcriptStatus']
    transcriptText: string
} | null

export interface YoutubeTranscriptBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<YoutubeTranscriptBackgroundEvent> {
    fetchTranscript(
        videoId: string,
        language: string,
    ): Promise<FetchTranscriptResult>
    /** Transcribes the audio of a video without captions; the user pays for it. */
    generateTranscriptFromAudio(
        videoId: string,
        language: string,
        options?: RpcCallOptions,
    ): Promise<FetchTranscriptResult>
    /** Syncs playback rate with YouTube's MAIN-world player and session storage. */
    setPagePlaybackRate(rate: number): Promise<void>
}

export interface YoutubeTranscriptBackgroundState {}
