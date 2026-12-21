import { OpenRouterApiError } from '../types'

export const OPENROUTER_CHAT_TRANSPORT_MAX_ATTEMPTS = 3
const OPENROUTER_CHAT_TRANSPORT_RETRY_BASE_DELAY_MS = 1_000

export function waitForTransportRetry(attempt: number): Promise<void> {
    return new Promise((resolve) =>
        setTimeout(
            resolve,
            OPENROUTER_CHAT_TRANSPORT_RETRY_BASE_DELAY_MS *
                Math.pow(2, attempt - 1),
        ),
    )
}

export function isTransientTransportError(error: unknown): boolean {
    if (!(error instanceof Error) || error.name === 'AbortError') {
        return false
    }
    if (error instanceof OpenRouterApiError) {
        return false
    }
    if (error instanceof TypeError && error.message.includes('fetch failed')) {
        return true
    }
    const record = error as {
        code?: unknown
        cause?: unknown
        errors?: unknown
    }
    const transientCodes = new Set([
        'ETIMEDOUT',
        'ECONNRESET',
        'ECONNREFUSED',
        'EAI_AGAIN',
        'ENETUNREACH',
        'EHOSTUNREACH',
    ])
    if (typeof record.code === 'string' && transientCodes.has(record.code)) {
        return true
    }
    return (
        isTransientTransportError(record.cause) ||
        (Array.isArray(record.errors) &&
            record.errors.some(isTransientTransportError))
    )
}
