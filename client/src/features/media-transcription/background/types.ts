import { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { RpcCallOptions } from '@/features/web-extension-rpc/types'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import type { VideoMetadata } from '@app/common/features/media-transcription/types'
import type { MediaTranscription } from '@app/common/features/media-transcription/types'
import type {
    ProcessVoiceInputRequest,
    ProcessVoiceInputResult,
} from '@app/common/features/voice-input/types'
export interface MediaTranscriptionBackgroundState {}

export interface MediaTranscriptionBackgroundEvent {}

export interface MediaTranscriptionBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<MediaTranscriptionBackgroundEvent> {
    transcribeMedia: (
        audioBase64: string | null,
        metadata: VideoMetadata,
        identifiers: string[],
        audioUrl?: string,
    ) => Promise<MediaTranscription>
    processVoiceInput: (
        input: ProcessVoiceInputRequest,
    ) => Promise<ProcessVoiceInputResult>
    findExistingTranscription: (
        identifiers: string[],
        options?: RpcCallOptions,
    ) => Promise<MediaTranscription | null>
}
