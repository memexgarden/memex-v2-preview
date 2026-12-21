import { Effect } from 'effect'
import { getNowIso } from '@app/common/storage/database-helpers'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { EMBED_DIMENSIONS, EMBED_MODEL } from '../constants'
import { isReadOnlyDemoSearch } from './resolve-effective-search-user'

const SEARCH_QUERY_EMBEDDING_CACHE_TTL_MS = 24 * 60 * 60 * 1000

export const normalizeHashInput = (value: unknown): string =>
    JSON.stringify(value, (_key, nestedValue: unknown) => {
        if (
            nestedValue == null ||
            typeof nestedValue !== 'object' ||
            Array.isArray(nestedValue)
        ) {
            return nestedValue
        }

        return Object.fromEntries(
            Object.entries(nestedValue as Record<string, unknown>)
                .filter(([, entryValue]) => entryValue !== undefined)
                .sort(([leftKey], [rightKey]) =>
                    leftKey.localeCompare(rightKey),
                ),
        )
    })

export const sha256Hex = async (value: unknown): Promise<string> => {
    const encoded = new TextEncoder().encode(normalizeHashInput(value))
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded)

    return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

export const normalizeSearchRewriteCacheQuery = (query: string): string =>
    query.normalize('NFKC').trim().replace(/\s+/g, ' ')

const buildSearchQueryEmbeddingHash = (
    semanticQueryText: string,
): Promise<string> =>
    sha256Hex(normalizeSearchRewriteCacheQuery(semanticQueryText))

/**
 * The embedding of a text is the same for every search, so repeated searches
 * reuse it from the indexed per-user `search_query_embeddings` cache.
 */
export async function readReusableQueryEmbedding(params: {
    semanticQueryText: string
    deps: FunctionHandlerDeps
}): Promise<number[] | undefined> {
    const userId = params.deps.userId
    if (!userId) {
        return undefined
    }
    try {
        const queryHash = await buildSearchQueryEmbeddingHash(
            params.semanticQueryText,
        )
        const embedding =
            await params.deps.searchWorkflow.cache.getOrLoadEmbedding(
                { userId, model: EMBED_MODEL, queryHash },
                () =>
                    params.deps.storage.search.getSearchQueryEmbedding({
                        userId,
                        model: EMBED_MODEL,
                        queryHash,
                        nowIso: getNowIso(),
                    }),
            )
        return embedding?.length === EMBED_DIMENSIONS ? embedding : undefined
    } catch (error) {
        params.deps.services.logger.warn(
            'Failed to read cached search query embedding; continuing with provider embedding',
            { error },
        )
        params.deps.services.backendSentry.captureException(error, {
            context: 'search:query-embedding-cache-read-fallback',
            extras: {
                userId,
                model: EMBED_MODEL,
            },
        })
        return undefined
    }
}

export function persistSearchQueryEmbeddingEffect(params: {
    semanticQueryText: string
    embedding: number[]
    deps: FunctionHandlerDeps
}): Effect.Effect<void, never> {
    const userId = params.deps.userId
    if (
        !userId ||
        isReadOnlyDemoSearch(params.deps) ||
        params.embedding.length !== EMBED_DIMENSIONS
    ) {
        return Effect.void
    }
    return Effect.gen(function* () {
        const nowIso = getNowIso()
        const queryHash = yield* Effect.tryPromise({
            try: () => buildSearchQueryEmbeddingHash(params.semanticQueryText),
            catch: (error) => error,
        })
        const expiresAt = new Date(
            Date.parse(nowIso) + SEARCH_QUERY_EMBEDDING_CACHE_TTL_MS,
        ).toISOString()
        params.deps.searchWorkflow.cache.setEmbedding(
            { userId, model: EMBED_MODEL, queryHash },
            params.embedding,
        )
        yield* Effect.tryPromise({
            try: () =>
                params.deps.storage.search.upsertSearchQueryEmbedding({
                    userId,
                    model: EMBED_MODEL,
                    queryHash,
                    embedding: params.embedding,
                    expiresAt,
                    nowIso,
                }),
            catch: (error) => error,
        })
    }).pipe(
        Effect.catch((error: unknown) =>
            Effect.sync(() => {
                params.deps.services.logger.warn(
                    'Failed to write cached search query embedding',
                    { error },
                )
                params.deps.services.backendSentry.captureException(error, {
                    context: 'search:query-embedding-cache-write',
                    extras: {
                        userId,
                        model: EMBED_MODEL,
                    },
                })
            }),
        ),
    )
}

export function persistSearchQueryEmbedding(params: {
    semanticQueryText: string
    embedding: number[]
    deps: FunctionHandlerDeps
}): void {
    const userId = params.deps.userId
    if (
        !userId ||
        isReadOnlyDemoSearch(params.deps) ||
        params.embedding.length !== EMBED_DIMENSIONS
    ) {
        return
    }
    const writePromise = runBoundaryEffect(
        persistSearchQueryEmbeddingEffect(params),
    )

    const waitUntil = params.deps.services.edgeRuntime.getWaitUntil()
    if (waitUntil) {
        waitUntil(writePromise)
    } else {
        void writePromise
    }
}
