import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type {
    MemexServicesCredential,
    MemexServicesOpenRouterPath,
} from '@app/common/features/memex-services/contracts'
import type { MemexServicesOpenRouter } from '../../memex-services/services/create-memex-services-client'

/**
 * The one way a request without a stream reaches OpenRouter: with a key
 * directly, otherwise through the memex.garden account of the instance, which
 * pays with Memex credits.
 */
export function postOpenRouter(params: {
    url: string
    path: MemexServicesOpenRouterPath
    apiKey?: string
    headers?: Record<string, string>
    body: Record<string, unknown>
    signal?: AbortSignal
    memexServices?: MemexServicesOpenRouter
    memexServicesCredential?: MemexServicesCredential | null
}): Effect.Effect<Response, unknown> {
    if (params.apiKey) {
        const apiKey = params.apiKey
        return Effect.tryPromise({
            try: (effectSignal) =>
                fetch(params.url, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${apiKey}`,
                        'Content-Type': 'application/json',
                        'HTTP-Referer': 'https://memex.garden',
                        'X-Title': 'Memex',
                        ...params.headers,
                    },
                    body: JSON.stringify(params.body),
                    signal: params.signal
                        ? combineSignals(params.signal, effectSignal)
                        : effectSignal,
                }),
            catch: (error) => error,
        })
    }
    if (!params.memexServices) {
        return Effect.fail(new Error('OpenRouter API key is required'))
    }
    const memexServices = params.memexServices
    return Effect.gen(function* () {
        const { status, body } = yield* memexServices.request(
            params.memexServicesCredential ?? null,
            params.path,
            params.body,
            params.signal,
        )
        return new Response(
            typeof body === 'string' ? body : JSON.stringify(body),
            {
                status,
                headers: { 'Content-Type': 'application/json' },
            },
        )
    })
}
