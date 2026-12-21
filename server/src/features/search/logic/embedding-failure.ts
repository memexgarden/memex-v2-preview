import type { EmbeddingFailureReason } from '@app/common/features/search/search-warnings'
import {
    isMemexCreditsExhaustedError,
    MemexServicesError,
} from '../../memex-services/errors'

export const isMissingOpenRouterConfigError = (error: unknown): boolean =>
    error instanceof Error &&
    error.message.includes('OpenRouter API key is required')

/** Why a search runs without embeddings; only 'generation_failed' is a fault. */
export function getEmbeddingFailureReason(
    error: unknown,
): EmbeddingFailureReason {
    if (isMemexCreditsExhaustedError(error)) return 'memex_credits_exhausted'
    return isMissingOpenRouterConfigError(error) ||
        (error instanceof MemexServicesError &&
            error.errorCode === 'MEMEX_SERVICES_NOT_CONNECTED')
        ? 'missing_openrouter_config'
        : 'generation_failed'
}
