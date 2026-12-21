export interface ElevenLabsCredentialStatus {
    configured: boolean
    valid: boolean
    keyHint: string | null
    validatedAt: string | null
    invalidatedAt: string | null
    errorMessage: string | null
}

export function createEmptyElevenLabsCredentialStatus(): ElevenLabsCredentialStatus {
    return {
        configured: false,
        valid: false,
        keyHint: null,
        validatedAt: null,
        invalidatedAt: null,
        errorMessage: null,
    }
}

export function maskElevenLabsApiKey(value: string): string | null {
    const normalized = value.trim()
    if (!normalized) return null
    return `••••${normalized.slice(-4)}`
}
