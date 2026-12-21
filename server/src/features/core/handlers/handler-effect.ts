import { Cause, Effect, Exit, Result } from 'effect'

export class RequestCancelledError extends Error {
    readonly httpStatus = 499

    constructor() {
        super('Request cancelled')
        this.name = 'RequestCancelledError'
    }
}

function unwrapExit<A, E>(exit: Exit.Exit<A, E>, signal?: AbortSignal): A {
    if (Exit.isSuccess(exit)) {
        return exit.value
    }
    const { cause } = exit
    if (Cause.hasInterruptsOnly(cause) && signal?.aborted) {
        throw new RequestCancelledError()
    }
    const expected = Cause.findError(cause)
    if (Result.isSuccess(expected)) {
        throw expected.success
    }
    const defect = Cause.findDefect(cause)
    if (Result.isSuccess(defect)) {
        throw defect.success
    }
    throw Cause.squash(cause)
}

/**
 * Runs a backend Effect for a cloud function handler, aborting on caller
 * disconnect and mapping that cancellation to HTTP 499.
 */
export async function runHandlerEffect<A, E>(
    work: Effect.Effect<A, E>,
    request?: Pick<Request, 'signal'>,
): Promise<A> {
    const signal = request?.signal
    if (signal?.aborted) {
        throw new RequestCancelledError()
    }
    const exit = await Effect.runPromiseExit(
        work,
        signal ? { signal } : undefined,
    )
    return unwrapExit(exit, signal)
}

/**
 * Runs a backend Effect at a Promise-contract boundary (for example a
 * composition root adapting an Effect Logic to an existing Promise interface).
 */
export async function runBoundaryEffect<A, E>(
    work: Effect.Effect<A, E>,
    options?: { signal?: AbortSignal },
): Promise<A> {
    const exit = await Effect.runPromiseExit(work, options)
    return unwrapExit(exit, options?.signal)
}
