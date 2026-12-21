import type { BackendSentryServiceInterface } from '../features/error-handling/services/sentry'

type AsyncErrorClassification = 'external-service' | 'implementation'

function normalizeError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error))
}

function messageLooksExternal(message: string): boolean {
    return (
        message.includes('failed to fetch') ||
        message.includes('network') ||
        message.includes('timeout') ||
        message.includes('status ') ||
        message.includes('forbidden') ||
        message.includes('unauthorized') ||
        message.includes('too many requests') ||
        message.includes('service unavailable') ||
        message.includes('cloudflare') ||
        message.includes('openrouter') ||
        message.includes('transcribe')
    )
}

function classifyAsyncError(error: unknown): AsyncErrorClassification {
    const normalizedError = normalizeError(error)
    return messageLooksExternal(normalizedError.message.toLowerCase())
        ? 'external-service'
        : 'implementation'
}

export function reportAsyncEnrichmentIssue(params: {
    backendSentry: BackendSentryServiceInterface
    error: unknown
    contentType: string
    stage: string
    entityId?: string
    userId?: string | null
    extras?: Record<string, string | number | boolean | null | undefined>
}): void {
    const normalizedError = normalizeError(params.error)
    params.backendSentry.captureException(normalizedError, {
        context: `async-enrichment:${params.contentType}:${params.stage}`,
        extras: {
            entityId: params.entityId,
            userId: params.userId ?? undefined,
            classification: classifyAsyncError(normalizedError),
            ...params.extras,
        },
    })
}
