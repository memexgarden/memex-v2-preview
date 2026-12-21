import type {
    ProcessVoiceInputRequest,
    ProcessVoiceInputResult,
} from '@app/common/features/voice-input/types'
import { DEFAULT_VOICE_CLEANUP_PROMPT } from '@app/common/features/voice-input/constants'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { VoiceInputWorkflow } from '../types'

function extractTranscript(response: {
    text?: string
    segments?: Array<{ text: string }>
    provider_error?: { message: string }
}): string {
    if (response.provider_error?.message) {
        throw new Error(response.provider_error.message)
    }

    const transcript =
        response.text?.trim() ??
        response.segments
            ?.map((segment) => segment.text.trim())
            .filter(Boolean)
            .join(' ')
            .trim()

    if (!transcript) {
        throw new Error('No speech was detected in the recording.')
    }

    return transcript
}

export class VoiceInputLogic implements VoiceInputWorkflow {
    constructor(
        private readonly deps: {
            services: Pick<
                FunctionHandlerDeps['services'],
                'mediaTranscription'
            >
            executeProviderRuntimeTask: FunctionHandlerDeps['aiRuntimeWorkflow']['executeProviderRuntimeTask']
        },
    ) {}

    async processVoiceInput(
        input: ProcessVoiceInputRequest,
        userId: string | null,
    ): Promise<ProcessVoiceInputResult> {
        if (!input.audioBase64.trim()) {
            throw new Error('Voice recording is empty.')
        }
        if (!input.mimeType.startsWith('audio/')) {
            throw new Error('Voice recording must be an audio file.')
        }

        const bytes = new Uint8Array(Buffer.from(input.audioBase64, 'base64'))
        if (bytes.byteLength === 0) {
            throw new Error('Voice recording is empty.')
        }

        const transcription =
            await this.deps.services.mediaTranscription.transcribeMediaBytes({
                bytes,
                mimeType: input.mimeType,
                fileName: 'voice-input.webm',
            })
        const transcript = extractTranscript(transcription)

        if (!input.cleanup) {
            return { transcript, text: transcript }
        }

        const selectedText = input.selectedText?.trim()
        const cleanupInput = selectedText
            ? `## Spoken refinement instruction\n${transcript}\n\n## Selected text to refine\n${selectedText}`
            : transcript

        if (!userId) {
            throw new Error('Sign in before using AI voice cleanup')
        }
        const providerResult = await this.deps.executeProviderRuntimeTask({
            userId,
            taskKind: 'voice_rewrite',
            input: cleanupInput,
            instructionProfile: {
                id: 'voice_cleanup',
                version: '1',
                instructions: DEFAULT_VOICE_CLEANUP_PROMPT,
            },
            metadata: {
                userActionId: input.userActionId,
                hasSelectedText: Boolean(selectedText),
            },
        })
        const cleanedText = providerResult.outputText!

        return {
            transcript,
            text: cleanedText.trim() || transcript,
        }
    }
}
