import { Effect, Result } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { InstanceFeatureSettings } from '@app/common/features/self-hosting/feature-settings'
import type {
    AdminUpdateCredentials,
    AdminUpdateServiceInterface,
} from '../services/types'

const RESTART_POLL_MS = 1_500
const RESTART_TIMEOUT_MS = 5 * 60 * 1000

function waitForAbort(signal: AbortSignal): Effect.Effect<void> {
    return Effect.callback<void>((resume) => {
        if (signal.aborted) {
            resume(Effect.void)
            return
        }
        const onAbort = () => resume(Effect.void)
        signal.addEventListener('abort', onAbort, { once: true })
        return Effect.sync(() => signal.removeEventListener('abort', onAbort))
    })
}

/** The settings once the restarted server answers; null when the signal aborted first. Requests fail while the services restart; only the last failure counts, once the wait times out. */
export function waitForRestartEffect({
    service,
    credentials,
    startedAt,
    signal,
}: {
    service: Pick<AdminUpdateServiceInterface, 'getFeatures'>
    credentials: AdminUpdateCredentials
    /** `startedAt` of the settings before the restart. */
    startedAt: number
    signal: AbortSignal
}): Effect.Effect<InstanceFeatureSettings | null, Error> {
    return Effect.gen(function* () {
        const deadline = Date.now() + RESTART_TIMEOUT_MS
        let lastError: unknown = null
        while (Date.now() < deadline) {
            yield* Effect.raceFirst(
                Effect.sleep(RESTART_POLL_MS),
                waitForAbort(signal),
            )
            if (signal.aborted) return null
            const outcome = yield* Effect.result(
                Effect.tryPromise({
                    try: (requestSignal) =>
                        service.getFeatures({
                            ...credentials,
                            signal: combineSignals(signal, requestSignal),
                        }),
                    catch: (error) => error,
                }),
            )
            if (Result.isSuccess(outcome)) {
                if (outcome.success.startedAt !== startedAt) {
                    return outcome.success
                }
            } else {
                if (signal.aborted) return null
                lastError = outcome.failure
            }
        }
        return yield* Effect.fail(
            new Error(
                'Memex did not come back after the restart. Reload this page to check again.',
                { cause: lastError },
            ),
        )
    })
}
