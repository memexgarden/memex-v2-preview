import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type {
    AdminUpdateCredentials,
    AdminUpdateServiceInterface,
} from '../services/types'
import type { SignUpProvider } from './sign-up-providers'

const VERIFICATION_POLL_MS = 1_000
const VERIFICATION_TIMEOUT_MS = 5 * 60 * 1000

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

/**
 * Opens the provider's sign-in with these credentials and finishes once the
 * instance reports that it completed. Run it from a click: it opens a popup.
 */
export function verifyProviderCredentialsEffect({
    service,
    getCredentials,
    input,
    signal,
}: {
    service: Pick<
        AdminUpdateServiceInterface,
        'startSetupProviderVerification' | 'setupProviderVerificationStatus'
    >
    getCredentials: () => Effect.Effect<AdminUpdateCredentials, unknown>
    input: { provider: SignUpProvider; clientId: string; clientSecret: string }
    signal: AbortSignal
}): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
        if (signal.aborted) return Effect.interrupt
        const popup = window.open('', '_blank', 'popup')
        if (!popup) {
            return Effect.fail(
                new Error(
                    'Allow popups for this page, then try verifying again.',
                ),
            )
        }
        popup.opener = null
        const closePopup = () => popup.close()
        signal.addEventListener('abort', closePopup, { once: true })
        return Effect.gen(function* () {
            const credentials = yield* getCredentials()
            if (signal.aborted) return yield* Effect.interrupt
            const { id, url } = yield* Effect.tryPromise({
                try: (requestSignal) =>
                    service.startSetupProviderVerification({
                        ...credentials,
                        input,
                        signal: combineSignals(signal, requestSignal),
                    }),
                catch: (error) => error,
            })
            if (signal.aborted) return yield* Effect.interrupt
            popup.location.replace(url)
            const deadline = Date.now() + VERIFICATION_TIMEOUT_MS
            while (Date.now() < deadline) {
                const { status } = yield* Effect.tryPromise({
                    try: (requestSignal) =>
                        service.setupProviderVerificationStatus({
                            ...credentials,
                            id,
                            signal: combineSignals(signal, requestSignal),
                        }),
                    catch: (error) => error,
                })
                if (signal.aborted) return yield* Effect.interrupt
                if (status === 'verified') return
                if (status === 'failed') {
                    return yield* Effect.fail(
                        new Error(
                            'Sign-in did not complete. Check the credentials and callback URL, then try again.',
                        ),
                    )
                }
                yield* Effect.raceFirst(
                    Effect.sleep(VERIFICATION_POLL_MS),
                    waitForAbort(signal),
                )
                if (signal.aborted) return yield* Effect.interrupt
            }
            return yield* Effect.fail(
                new Error(
                    'The sign-in check expired. Open Verify credentials to try again.',
                ),
            )
        }).pipe(
            Effect.ensuring(
                Effect.sync(() => {
                    signal.removeEventListener('abort', closePopup)
                    closePopup()
                }),
            ),
        )
    })
}

/** Promise facade for callers that have not moved to Effect yet. */
export function verifyProviderCredentials({
    service,
    getCredentials,
    input,
    signal,
}: {
    service: Pick<
        AdminUpdateServiceInterface,
        'startSetupProviderVerification' | 'setupProviderVerificationStatus'
    >
    getCredentials: () => Promise<AdminUpdateCredentials>
    input: { provider: SignUpProvider; clientId: string; clientSecret: string }
    signal: AbortSignal
}): Promise<void> {
    return Effect.runPromise(
        verifyProviderCredentialsEffect({
            service,
            getCredentials: () =>
                Effect.tryPromise({
                    try: () => getCredentials(),
                    catch: (error) => error,
                }),
            input,
            signal,
        }),
        { signal },
    )
}
