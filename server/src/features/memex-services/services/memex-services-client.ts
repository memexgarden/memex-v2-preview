import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { FetchedSocialContent } from '@app/common/features/content-api/types'
import {
    MEMEX_SERVICES_FUNCTION,
    type MemexServicesAccount,
    type MemexServicesCredential,
    type MemexServicesEmbeddingInput,
    type MemexServicesOpenRouterPath,
    type MemexServicesOpenRouterResponse,
    type MemexServicesRequest,
} from '@app/common/features/memex-services/contracts'
import {
    appendMemexEndpointPath,
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    resolveMemexPublicEndpoints,
} from '@app/common/features/self-hosting/endpoints'
import type { EmbeddingResponse } from '../../open-router/services/embedding-request'
import { isMemexServicesErrorCode, MemexServicesError } from '../errors'

const AUTH_HEADERS: Record<
    MemexServicesCredential['kind'],
    (value: string) => Record<string, string>
> = {
    'instance-token': (token) => ({ Authorization: `Bearer ${token}` }),
    'api-key': (apiKey) => ({ 'x-api-key': apiKey }),
}

/** The services of memex.garden, billed to the account that connected this instance. A new service only adds a method that calls `request`. */
export class MemexServicesClient {
    constructor(
        private readonly credential: MemexServicesCredential,
        private readonly hostedOrigin = HOSTED_MEMEX_PUBLIC_ORIGIN,
    ) {}

    private request<T>(
        body: MemexServicesRequest,
        signal: AbortSignal | undefined,
    ): Effect.Effect<T, unknown> {
        return Effect.gen({ self: this }, function* () {
            const response = yield* Effect.tryPromise({
                try: (effectSignal) =>
                    fetch(
                        appendMemexEndpointPath(
                            resolveMemexPublicEndpoints(this.hostedOrigin)
                                .functionsUrl,
                            MEMEX_SERVICES_FUNCTION,
                        ),
                        {
                            method: 'POST',
                            redirect: 'error',
                            headers: {
                                ...AUTH_HEADERS[this.credential.kind](
                                    this.credential.value,
                                ),
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify(body),
                            signal: signal
                                ? combineSignals(signal, effectSignal)
                                : effectSignal,
                        },
                    ),
                catch: (error) => error,
            })
            if (response.ok) {
                return yield* Effect.tryPromise({
                    try: () => response.json() as Promise<T>,
                    catch: (error) => error,
                })
            }
            const payload: unknown = yield* Effect.tryPromise({
                try: () => response.json(),
                catch: () => null,
            }).pipe(Effect.catch(() => Effect.succeed(null)))
            if (
                payload &&
                typeof payload === 'object' &&
                'errorCode' in payload &&
                isMemexServicesErrorCode(payload.errorCode)
            ) {
                return yield* Effect.fail(
                    new MemexServicesError(payload.errorCode),
                )
            }
            const message =
                payload &&
                typeof payload === 'object' &&
                'message' in payload &&
                typeof payload.message === 'string'
                    ? `: ${payload.message}`
                    : ''
            return yield* Effect.fail(
                new Error(
                    `memex.garden could not answer the "${body.service}" request (HTTP ${response.status})${message}`,
                ),
            )
        })
    }

    getAccount(
        signal: AbortSignal,
    ): Effect.Effect<MemexServicesAccount, unknown> {
        return this.request({ service: 'account' }, signal)
    }

    requestEmbeddings(
        input: MemexServicesEmbeddingInput,
        signal: AbortSignal,
    ): Effect.Effect<EmbeddingResponse, unknown> {
        return this.request({ service: 'embeddings', input }, signal)
    }

    requestContent(
        url: string,
        signal: AbortSignal,
    ): Effect.Effect<FetchedSocialContent, unknown> {
        return this.request({ service: 'content', url }, signal)
    }

    requestOpenRouter(
        path: MemexServicesOpenRouterPath,
        body: Record<string, unknown>,
        signal?: AbortSignal,
    ): Effect.Effect<MemexServicesOpenRouterResponse, unknown> {
        return this.request({ service: 'openrouter', path, body }, signal)
    }

    disconnect(signal: AbortSignal): Effect.Effect<void, unknown> {
        return this.request<unknown>({ service: 'disconnect' }, signal).pipe(
            Effect.asVoid,
        )
    }
}
