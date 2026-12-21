export interface GroqTranscriptionSegment {
    id?: number
    start: number
    end: number
    text: string
}

export interface GroqTranscriptionResponse {
    task?: string
    language?: string
    duration?: number
    text?: string
    segments?: GroqTranscriptionSegment[]
}

export interface GroqSpeechToTextServiceInterface {
    transcribeAudioUrl(audioUrl: string): Promise<GroqTranscriptionResponse>
}
