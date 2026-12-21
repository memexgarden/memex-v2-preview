import type { AIModelSelection } from '@app/common/features/entitlements/types'

export interface ProcessVoiceInputRequest {
    userActionId: string
    modelSelection: AIModelSelection
    audioBase64: string
    mimeType: string
    cleanup: boolean
    selectedText?: string
}

export interface ProcessVoiceInputResult {
    transcript: string
    text: string
}
