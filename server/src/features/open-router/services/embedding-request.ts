import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { MemexServicesEmbeddingInput } from '@app/common/features/memex-services/contracts'
import {
    EMBED_DIMENSIONS,
    EMBED_ENCODING_FORMAT,
    EMBED_MODEL,
} from '~/utils/embedding-config'
import type { OpenRouterUsageMetadata } from '../types'
import { assertOpenRouterResponseOk } from './response-error'

export type EmbeddingInput = MemexServicesEmbeddingInput

export type EmbeddingResponse = {
    data: Array<{ embedding: number[] }>
    id?: string
    usage?: OpenRouterUsageMetadata
}

/** Asks OpenRouter for embeddings in the model and size of the search index. */
export function requestOpenRouterEmbeddings(params: {
    apiKey: string
    input: EmbeddingInput
    signal?: AbortSignal
}): Effect.Effect<EmbeddingResponse, unknown> {
    return Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
            try: (effectSignal) =>
                fetch('https://openrouter.ai/api/v1/embeddings', {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${params.apiKey}`,
                        'Content-Type': 'application/json',
                        'HTTP-Referer': 'https://memex.garden',
                        'X-Title': 'Memex',
                    },
                    body: JSON.stringify({
                        model: EMBED_MODEL,
                        input: params.input,
                        dimensions: EMBED_DIMENSIONS,
                        encoding_format: EMBED_ENCODING_FORMAT,
                    }),
                    signal: params.signal
                        ? combineSignals(params.signal, effectSignal)
                        : effectSignal,
                }),
            catch: (error) => error,
        })
        yield* Effect.tryPromise({
            try: () => assertOpenRouterResponseOk(response),
            catch: (error) => error,
        })
        return yield* Effect.tryPromise({
            try: () => response.json() as Promise<EmbeddingResponse>,
            catch: (error) => error,
        })
    })
}
