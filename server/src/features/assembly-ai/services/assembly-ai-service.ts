import { AssemblyAI } from 'assemblyai'
import type {
    AssemblyAIServiceInterface,
    AssemblyAITranscriptionLimit,
} from '../types'

export class AssemblyAIService implements AssemblyAIServiceInterface {
    private client: AssemblyAI

    constructor(private config: { apiKey: string }) {
        this.client = new AssemblyAI({
            apiKey: config.apiKey,
        })
    }

    /**
     * Transcribe audio from a URL using AssemblyAI's batch transcription API
     */
    async transcribeAudioFile(
        audioUrl: string,
        options: AssemblyAITranscriptionLimit,
    ): Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }> {
        return this.transcribe({ audio: audioUrl }, options)
    }

    /**
     * Transcribe audio from a Buffer using AssemblyAI's batch transcription API
     */
    async transcribeAudioBuffer(
        audioBuffer: Buffer,
        options: AssemblyAITranscriptionLimit,
    ): Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }> {
        return this.transcribe({ audio: audioBuffer }, options)
    }

    private async transcribe(
        params: { audio: string | Buffer },
        options: AssemblyAITranscriptionLimit,
    ): Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }> {
        // A non-finite limit is serialised as null, which sets no limit at all.
        const audioEndAtMs = Math.ceil(options.maxDurationSeconds * 1000)
        if (!Number.isSafeInteger(audioEndAtMs) || audioEndAtMs <= 0) {
            throw new Error('Transcription limit must be a positive duration')
        }
        try {
            const transcript = await this.client.transcripts.transcribe({
                ...params,
                audio_end_at: audioEndAtMs,
                punctuate: true,
                format_text: true,
                speaker_labels: false,
            })

            if (transcript.status === 'error') {
                throw new Error(`Transcription failed: ${transcript.error}`)
            }

            // Convert AssemblyAI format to our internal format
            const segments =
                transcript.words?.map((word) => ({
                    offset: this.formatTime(word.start / 1000), // start/end are in ms
                    text: word.text,
                    duration: (word.end - word.start) / 1000,
                })) || []

            const transcriptText = segments.map((s) => s.text).join(' ')

            return {
                transcript: segments,
                transcriptText,
            }
        } catch (error) {
            console.error('AssemblyAI transcription error:', error)
            throw error
        }
    }

    /**
     * Format time in seconds to HH:MM:SS format
     */
    private formatTime(seconds: number): string {
        const hours = Math.floor(seconds / 3600)
        const minutes = Math.floor((seconds % 3600) / 60)
        const secs = Math.floor(seconds % 60)

        if (hours > 0) {
            return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
        } else {
            return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
        }
    }

    /**
     * Get transcription status by ID
     */
    async getTranscriptStatus(transcriptId: string) {
        return this.client.transcripts.get(transcriptId)
    }
}
