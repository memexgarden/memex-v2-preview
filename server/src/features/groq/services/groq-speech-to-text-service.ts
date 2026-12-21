import type {
    GroqSpeechToTextServiceInterface,
    GroqTranscriptionResponse,
} from './types'

export class GroqSpeechToTextService implements GroqSpeechToTextServiceInterface {
    constructor(private config: { apiKey: string }) {}

    async transcribeAudioUrl(
        audioUrl: string,
    ): Promise<GroqTranscriptionResponse> {
        const formData = new FormData()
        formData.set('model', 'whisper-large-v3-turbo')
        formData.set('response_format', 'verbose_json')
        formData.append('timestamp_granularities[]', 'segment')
        formData.set('url', audioUrl)

        const response = await fetch(
            'https://api.groq.com/openai/v1/audio/transcriptions',
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${this.config.apiKey}`,
                },
                body: formData,
            },
        )

        if (!response.ok) {
            const errorText = await response.text()
            throw new Error(
                `Groq transcription failed (status ${response.status}): ${errorText}`,
            )
        }

        return (await response.json()) as GroqTranscriptionResponse
    }
}
