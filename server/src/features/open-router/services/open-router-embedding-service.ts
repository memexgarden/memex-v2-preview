import { Effect } from 'effect'
import type { MemexServicesCredential } from '@app/common/features/memex-services/contracts'
import type { MemexServicesEmbeddings } from '../../memex-services/services/create-memex-services-client'
import type {
    OpenRouterEmbeddingDispatchResult,
    OpenRouterEmbeddingServiceInterface,
} from '../types'
import {
    requestOpenRouterEmbeddings,
    type EmbeddingInput,
    type EmbeddingResponse,
} from './embedding-request'
import { createRequestAbortController } from './request-abort-controller'

export class OpenRouterEmbeddingService implements OpenRouterEmbeddingServiceInterface {
    constructor(
        private config: {
            apiKey: string
            requestTimeoutMs?: number
            /** Embeddings billed in Memex credits, for an instance without its own key. */
            memexServices?: MemexServicesEmbeddings
        },
    ) {}

    hasApiKey(): boolean {
        return Boolean(this.config.apiKey)
    }

    supportsEmbeddings(): Effect.Effect<boolean, never> {
        return Effect.succeed(this.hasApiKey())
    }

    private embed(
        input: EmbeddingInput,
        requestApiKey?: string,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<OpenRouterEmbeddingDispatchResult<number[][]>, unknown> {
        const apiKey = requestApiKey || this.config.apiKey
        const { memexServices } = this.config
        // Retries belong to the OpenRouter logic, which only repeats a
        // dropped connection.
        return Effect.acquireUseRelease(
            Effect.sync(() =>
                createRequestAbortController(
                    undefined,
                    this.config.requestTimeoutMs,
                ),
            ),
            ({ signal }) =>
                Effect.gen(function* () {
                    let response: EmbeddingResponse
                    if (apiKey) {
                        response = yield* requestOpenRouterEmbeddings({
                            apiKey,
                            input,
                            signal,
                        })
                    } else if (memexServices) {
                        response = yield* memexServices.requestEmbeddings(
                            memexServicesCredential ?? null,
                            input,
                            signal,
                        )
                    } else {
                        return yield* Effect.fail(
                            new Error('OpenRouter API key is required'),
                        )
                    }
                    return {
                        value: response.data.map(({ embedding }) => embedding),
                        usage: response.usage,
                        providerGenerationId:
                            response.id ??
                            response.usage?.provider_generation_id,
                    }
                }),
            ({ cleanup }) => Effect.sync(() => cleanup()),
        )
    }

    generateEmbedding(
        text: string,
        apiKey?: string,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<OpenRouterEmbeddingDispatchResult<number[]>, unknown> {
        return this.embed(text, apiKey, memexServicesCredential).pipe(
            Effect.map((result) => ({ ...result, value: result.value[0] })),
        )
    }

    generateEmbeddings(
        texts: string[],
        apiKey?: string,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<OpenRouterEmbeddingDispatchResult<number[][]>, unknown> {
        if (texts.length === 0) return Effect.succeed({ value: [] })
        return this.embed(texts, apiKey, memexServicesCredential)
    }

    generateImageEmbedding(
        imageUrl: string,
        apiKey?: string,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<OpenRouterEmbeddingDispatchResult<number[]>, unknown> {
        return this.embed(
            [
                {
                    content: [
                        { type: 'image_url', image_url: { url: imageUrl } },
                    ],
                },
            ],
            apiKey,
            memexServicesCredential,
        ).pipe(Effect.map((result) => ({ ...result, value: result.value[0] })))
    }
}
