import { Effect } from 'effect'
import type {
    MemexServicesCredential,
    MemexServicesOpenRouterPath,
    MemexServicesOpenRouterResponse,
} from '@app/common/features/memex-services/contracts'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import type { EmbeddingResponse } from '../../open-router/services/embedding-request'
import { MemexServicesError } from '../errors'
import { MemexServicesClient } from './memex-services-client'

// Only a local test points an instance at another memex.garden.
export const resolveMemexServicesOrigin = (configured: string): string =>
    configured.trim() || HOSTED_MEMEX_PUBLIC_ORIGIN

export const createMemexServicesClient = (
    credential: MemexServicesCredential,
    origin: string,
): MemexServicesClient => new MemexServicesClient(credential, origin)

/** Embeddings paid with the credits of the memex.garden account whose credential the caller read. */
export function createMemexServicesEmbeddings(origin: string) {
    return {
        requestEmbeddings: (
            credential: MemexServicesCredential | null,
            ...request: Parameters<MemexServicesClient['requestEmbeddings']>
        ): Effect.Effect<EmbeddingResponse, unknown> => {
            if (!credential) {
                return Effect.fail(
                    new MemexServicesError('MEMEX_SERVICES_NOT_CONNECTED'),
                )
            }
            return createMemexServicesClient(
                credential,
                origin,
            ).requestEmbeddings(...request)
        },
    }
}

export type MemexServicesEmbeddings = ReturnType<
    typeof createMemexServicesEmbeddings
>

/** OpenRouter calls paid with the credits of the memex.garden account whose credential the caller read. */
export function createMemexServicesOpenRouter(origin: string) {
    return {
        request: (
            credential: MemexServicesCredential | null,
            path: MemexServicesOpenRouterPath,
            body: Record<string, unknown>,
            signal?: AbortSignal,
        ): Effect.Effect<MemexServicesOpenRouterResponse, unknown> => {
            if (!credential) {
                return Effect.fail(
                    new MemexServicesError('MEMEX_SERVICES_NOT_CONNECTED'),
                )
            }
            return createMemexServicesClient(
                credential,
                origin,
            ).requestOpenRouter(path, body, signal)
        },
    }
}

export type MemexServicesOpenRouter = ReturnType<
    typeof createMemexServicesOpenRouter
>
