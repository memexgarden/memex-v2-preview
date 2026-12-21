/** Transcription stops here, so the provider never works past what was paid. */
export interface AssemblyAITranscriptionLimit {
    maxDurationSeconds: number
}

export interface AssemblyAIServiceInterface {
    transcribeAudioFile(
        audioUrl: string,
        options: AssemblyAITranscriptionLimit,
    ): Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }>
    transcribeAudioBuffer(
        audioBuffer: Buffer,
        options: AssemblyAITranscriptionLimit,
    ): Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }>
    getTranscriptStatus(transcriptId: string): Promise<unknown>
}
