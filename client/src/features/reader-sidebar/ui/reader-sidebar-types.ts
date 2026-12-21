import type { TaskState } from '@app/common/features/core/logic/logic'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import type { TranscriptionProgressStage } from '@app/common/features/media-transcription/transcription-progress'
import type { ReaderSidebarContent } from '../types'

export interface ReaderSidebarLogicState {
    content: ReaderSidebarContent | null
    contentKey: string | null
    transcript: TranscriptSegment[] | null
    showTranscript: TaskState
    searchTerm: string
    videoTime: number
    copyState: TaskState
    copyError: string | null
    addReferencesState: TaskState
    addReferencesError: string | null
    error: string | null
    /**
     * Set when the YouTube video has no captions. `costLabel` is the price of
     * generating the transcript from the audio, in credits.
     */
    noCaptions: { costLabel: string } | null
    generateTranscriptState: TaskState
    generateTranscriptError: string | null
    /**
     * Set while a post video is being transcribed. `stage` is null until the
     * transcription server reports progress (some providers never do).
     */
    transcription: {
        stage: TranscriptionProgressStage | null
        completedChunks: number
        totalChunks: number | null
    } | null
}
