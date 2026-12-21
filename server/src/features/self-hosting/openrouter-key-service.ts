import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { captureBackendSentryException } from '../../runtime/core/process-error-handler'
import { RequestBodyError } from './http'

// The model listing is public; only this endpoint rejects a wrong key.
const OPENROUTER_KEY_URL = 'https://openrouter.ai/api/v1/key'
const OPENROUTER_TIMEOUT_MS = 10_000

export function assertOpenRouterKey(
    apiKey: string,
): Effect.Effect<void, RequestBodyError> {
    return Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
            try: (signal) =>
                fetch(OPENROUTER_KEY_URL, {
                    redirect: 'error',
                    headers: { Authorization: `Bearer ${apiKey}` },
                    signal: combineSignals(
                        AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
                        signal,
                    ),
                }),
            catch: (error) => error,
        }).pipe(
            Effect.catch((error) => {
                void captureBackendSentryException(error, {
                    context: 'self-hosting:openrouter-key-check',
                })
                return Effect.fail(
                    new RequestBodyError(
                        'Memex could not reach OpenRouter to check this key. Try again.',
                        502,
                    ),
                )
            }),
        )
        if (response.ok) return
        if (response.status === 401 || response.status === 403) {
            return yield* Effect.fail(
                new RequestBodyError(
                    'OpenRouter rejected this key. Check it and try again.',
                    400,
                ),
            )
        }
        void captureBackendSentryException(
            new Error(`OpenRouter key check returned HTTP ${response.status}`),
            { context: 'self-hosting:openrouter-key-check' },
        )
        return yield* Effect.fail(
            new RequestBodyError(
                `OpenRouter could not check this key (HTTP ${response.status}). Try again.`,
                502,
            ),
        )
    })
}
