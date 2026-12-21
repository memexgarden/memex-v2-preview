import type { TranscriptionQuality } from '@app/common/features/transcription/types'
import type { ElevenLabsCredentialStatus } from '@app/common/features/transcription/elevenlabs-credentials'

export type ManageElevenLabsKeyInput =
    | { action: 'get' }
    | { action: 'save'; apiKey: string }
    | { action: 'remove' }

export interface ManageElevenLabsKeyOutput {
    credential: ElevenLabsCredentialStatus
}

export type TranscriptionCharge = {
    // Set when premium transcription runs on the user's own ElevenLabs key.
    elevenLabsApiKey?: string
    // Call once the transcript exists. Charges the longer of the duration
    // known up front and the duration that was actually transcribed.
    complete(params?: {
        transcribedDurationSeconds?: number | null
    }): Promise<void>
}

export interface PrepareTranscriptionChargeInput {
    transcriptionQuality: TranscriptionQuality
    speakerId?: boolean
    userId: string | null
    durationSeconds: number | null | undefined
    action: string
    details?: Record<string, unknown>
}

export interface TranscriptionWorkflow {
    prepareTranscriptionCharge(
        input: PrepareTranscriptionChargeInput,
    ): Promise<TranscriptionCharge>
    manageElevenLabsKey(
        userId: string,
        input: ManageElevenLabsKeyInput,
    ): Promise<ManageElevenLabsKeyOutput>
}
