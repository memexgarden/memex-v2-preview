import type {
    MediaTranscriptionRunnerServiceInterface,
    MediaTranscriptionRunnerTriggerInput,
} from './types'

export class HttpMediaTranscriptionRunnerService implements MediaTranscriptionRunnerServiceInterface {
    constructor(
        private readonly config: {
            serviceUrl: string
            authToken?: string
        },
    ) {}

    async trigger(
        input: MediaTranscriptionRunnerTriggerInput = {},
    ): Promise<void> {
        const serviceUrl = this.config.serviceUrl
        if (!serviceUrl) {
            throw new Error('Media transcription worker URL is not configured')
        }

        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
        }
        const authToken = this.config.authToken?.trim()
        if (authToken) {
            headers.Authorization = `Bearer ${authToken}`
        }

        const response = await fetch(
            `${serviceUrl.replace(/\/+$/g, '')}/run/media-transcription?wait=false`,
            {
                method: 'POST',
                headers,
                body: JSON.stringify(input),
            },
        )
        if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new Error(
                `Failed to trigger media transcription worker (status ${response.status}): ${body}`,
            )
        }
    }
}
