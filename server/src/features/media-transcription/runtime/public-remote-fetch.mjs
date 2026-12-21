import { Effect } from 'effect'

function tryPromise(tryFn) {
    return Effect.tryPromise({
        try: tryFn,
        catch: (error) => error,
    })
}

// Each redirect hop is resolved and checked again, so a public URL cannot
// redirect to a private address.
export function fetchPublicRemoteUrlEffect(
    rawUrl,
    init,
    resolveDestination,
    { createBlockedRemoteUrlError, maxRedirects, requestRemoteDestination },
) {
    return Effect.gen(function* () {
        let destination = yield* tryPromise(() => resolveDestination(rawUrl))

        for (let hop = 0; hop <= maxRedirects; hop += 1) {
            const response = yield* tryPromise((effectSignal) =>
                requestRemoteDestination(destination, {
                    ...init,
                    signal: init.signal
                        ? AbortSignal.any([init.signal, effectSignal])
                        : effectSignal,
                }),
            )
            if (
                response.status < 300 ||
                response.status >= 400 ||
                response.status === 304
            ) {
                return { response, finalUrl: destination.url.toString() }
            }

            yield* tryPromise(
                () => response.body?.cancel() ?? Promise.resolve(),
            ).pipe(Effect.ignore)
            const location = response.headers.get('location')
            if (!location) {
                return yield* Effect.fail(
                    new Error('Remote redirect is missing a destination'),
                )
            }
            const nextUrl = new URL(location, destination.url)
            if (
                destination.url.protocol === 'https:' &&
                nextUrl.protocol !== 'https:'
            ) {
                return yield* Effect.fail(createBlockedRemoteUrlError())
            }
            destination = yield* tryPromise(() => resolveDestination(nextUrl))
        }

        return yield* Effect.fail(
            new Error('Remote request exceeded redirect limit'),
        )
    })
}

// Promise boundary for the Promise-based callers in server.mjs.
export function fetchPublicRemoteUrlWithEffect(
    rawUrl,
    init,
    resolveDestination,
    deps,
) {
    return Effect.runPromise(
        fetchPublicRemoteUrlEffect(rawUrl, init, resolveDestination, deps),
    )
}
