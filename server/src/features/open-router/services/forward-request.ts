import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type {
    MemexServicesOpenRouterPath,
    MemexServicesOpenRouterResponse,
} from '@app/common/features/memex-services/contracts'

/** Sends a request of an instance to OpenRouter with the key of memex.garden, and returns the answer as it came. */
export function forwardOpenRouterRequest(params: {
    apiKey: string
    path: MemexServicesOpenRouterPath
    body: Record<string, unknown>
    signal?: AbortSignal
}): Effect.Effect<MemexServicesOpenRouterResponse, unknown> {
    return Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
            try: (effectSignal) =>
                fetch(`https://openrouter.ai/api/${params.path}`, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${params.apiKey}`,
                        'Content-Type': 'application/json',
                        'HTTP-Referer': 'https://memex.garden',
                        'X-Title': 'Memex',
                    },
                    body: JSON.stringify(params.body),
                    signal: params.signal
                        ? combineSignals(params.signal, effectSignal)
                        : effectSignal,
                }),
            catch: (error) => error,
        })
        const text = yield* Effect.tryPromise({
            try: () => response.text(),
            catch: (error) => error,
        })
        // An error page of a proxy is no JSON; the instance shows its text.
        const body = parseJson(text)
        return { status: response.status, body }
    })
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return text
    }
}
