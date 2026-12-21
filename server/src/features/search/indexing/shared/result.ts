import type { IndexContentResult } from './types'

export function buildIndexContentResult(params: {
    ftsUpdated: boolean
    embeddingUpdated: boolean
    skipEmbeddingsRequested: boolean
    skipEmbedding: boolean
    message?: string
    embeddingIssue?: IndexContentResult['embeddingIssue']
}): IndexContentResult {
    return {
        success: true,
        ftsUpdated: params.ftsUpdated,
        embeddingUpdated: params.embeddingUpdated,
        embeddingIssue: params.embeddingIssue,
        message:
            params.message ??
            (params.skipEmbeddingsRequested
                ? 'Embedding skipped by request'
                : params.skipEmbedding
                  ? 'Embedding skipped due to debouncing'
                  : undefined),
    }
}
