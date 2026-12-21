import type { BackendSentryServiceInterface } from '../../error-handling/services/sentry'

type ErrorDetails = {
    classification: 'external-service' | 'implementation'
    stage: string
}

function normalizeError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error))
}

function messageLooksExternal(message: string): boolean {
    const normalized = message.toLowerCase()
    return (
        normalized.includes('cloudflare') ||
        normalized.includes('provider') ||
        normalized.includes('transcrib') ||
        normalized.includes('fetch transcript') ||
        normalized.includes('fetch video info') ||
        normalized.includes('fetch channel info') ||
        normalized.includes('failed to fetch') ||
        normalized.includes('service unavailable') ||
        normalized.includes('status ') ||
        normalized.includes('timeout') ||
        normalized.includes('forbidden') ||
        normalized.includes('unauthorized') ||
        normalized.includes('too many requests') ||
        normalized.includes('network')
    )
}

export function classifyYoutubeEnrichmentError(error: unknown): ErrorDetails {
    const normalizedError = normalizeError(error)
    const message = normalizedError.message.toLowerCase()

    if (
        message.includes('no transcript') ||
        message.includes('transcript unavailable')
    ) {
        return {
            classification: 'external-service',
            stage: 'transcript-unavailable',
        }
    }

    if (messageLooksExternal(message)) {
        return {
            classification: 'external-service',
            stage: 'provider-error',
        }
    }

    return {
        classification: 'implementation',
        stage: 'runtime-error',
    }
}

export function reportYoutubeEnrichmentIssue(params: {
    backendSentry: BackendSentryServiceInterface
    error: unknown
    stage: string
    entityId?: string
    youtubeId?: string
    userId?: string | null
    extras?: Record<string, string | number | boolean | null | undefined>
}): void {
    const normalizedError = normalizeError(params.error)
    const classification = classifyYoutubeEnrichmentError(normalizedError)

    params.backendSentry.captureException(normalizedError, {
        context: `youtube-enrichment:${params.stage}`,
        extras: {
            entityId: params.entityId,
            youtubeId: params.youtubeId,
            userId: params.userId ?? undefined,
            classification: classification.classification,
            derivedStage: classification.stage,
            ...params.extras,
        },
    })
}
