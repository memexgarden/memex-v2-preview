import { OpenRouterApiError, type OpenRouterChatOptions } from '../types'

export type ChatRetryPolicy = {
    maximumTransportAttempts: number
    isTransientTransportError(error: unknown): boolean
    shouldRetryWithRequiredReasoning(params: {
        error: unknown
        modelId: string
    }): boolean
}

export function shouldRetryWithRequiredReasoning(params: {
    error: unknown
    options: OpenRouterChatOptions
    modelId: string
}): boolean {
    if (
        params.options.reasoning ||
        params.modelId.trim().toLowerCase().startsWith('openai/gpt-oss')
    ) {
        return false
    }
    if (!(params.error instanceof OpenRouterApiError)) return false
    const searchText = [params.error.message, params.error.body]
        .join('\n')
        .toLowerCase()
    return (
        searchText.includes('reasoning is mandatory') &&
        searchText.includes('cannot be disabled')
    )
}

export function shouldRetryWithFallback(error: unknown): boolean {
    if (!(error instanceof Error) || error.name !== 'OpenRouterApiError') {
        return false
    }
    const providerError = error as Error & { status?: unknown; body?: unknown }
    if (typeof providerError.status !== 'number') {
        return false
    }
    if (
        providerError.status === 401 ||
        providerError.status === 402 ||
        providerError.status === 403
    ) {
        return false
    }
    if (providerError.status === 429) {
        return true
    }

    const searchText = [
        providerError.message,
        typeof providerError.body === 'string' ? providerError.body : '',
    ]
        .join('\n')
        .toLowerCase()
    return (
        searchText.includes('temporarily rate-limited upstream') ||
        searchText.includes('rate-limited upstream') ||
        searchText.includes('rate limit') ||
        searchText.includes('upstream provider rejected') ||
        searchText.includes('provider returned error') ||
        searchText.includes('provider returned no completion') ||
        (searchText.includes('model') && searchText.includes('rejected'))
    )
}
