export interface MediaTranscriptionSegment {
    start: number
    end: number
    text: string
    speakerId?: string
}

export interface MediaTranscriptionResponse {
    text?: string
    segments?: MediaTranscriptionSegment[]
    transcription_info?: {
        language?: string
        duration?: number
    }
    provider_error?: {
        message: string
        code?: string
        status?: number
    }
    _debug?: {
        mode: 'test'
        worker: {
            selectedPath?: 'url-session-hls' | 'streamed-mp4'
            stages: Array<{
                name: string
                status: 'succeeded' | 'failed' | 'skipped'
                durationMs?: number
                details?: Record<string, unknown>
            }>
        }
        container?: {
            stages: Array<{
                name: string
                status: 'succeeded' | 'failed' | 'skipped'
                durationMs?: number
                details?: Record<string, unknown>
            }>
        }
    }
}
