import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { runTask } from '@app/common/features/core/logic/logic-task'
import type { AiExecutionEvent } from '@app/common/features/ai-runtime'
import { isAbortError } from '@/features/web-extension-rpc'

export type ChatStreamTermination = 'explicit-stop' | 'view-release'

export interface ActiveChatStreamSession {
    readonly requestId: number
    readonly threadId: string
    readonly ownerViewSignal: AbortSignal
    readonly viewAbortController: AbortController
    readonly viewSignal: AbortSignal
    readonly isConversationRestart: boolean
    streamStarted: boolean
    providerIterator: AsyncIterator<AiExecutionEvent> | null
    providerExecutionId?: string
    cancelledExecutionId?: string
    termination: ChatStreamTermination | null
    preservePartialResponse: boolean
}

export function createChatStreamSession(params: {
    requestId: number
    threadId: string
    ownerViewSignal: AbortSignal
    isConversationRestart: boolean
}): ActiveChatStreamSession {
    const viewAbortController = new AbortController()
    return {
        requestId: params.requestId,
        threadId: params.threadId,
        ownerViewSignal: params.ownerViewSignal,
        viewAbortController,
        viewSignal: combineSignals(
            params.ownerViewSignal,
            viewAbortController.signal,
        ),
        isConversationRestart: params.isConversationRestart,
        streamStarted: false,
        providerIterator: null,
        providerExecutionId: undefined,
        cancelledExecutionId: undefined,
        termination: null,
        preservePartialResponse: false,
    }
}

export function readStreamTermination(
    session: ActiveChatStreamSession,
): ChatStreamTermination | null {
    return session.termination
}

export function disposeChatStreamSession(
    session: ActiveChatStreamSession,
): void {
    if (!session.viewAbortController.signal.aborted) {
        session.viewAbortController.abort()
    }
}

export async function runViewerTask<T, E = unknown>(params: {
    name: string
    signal: AbortSignal
    deps: unknown
    work: () => Promise<T> | Effect.Effect<T, E>
}): Promise<{ kind: 'value'; value: T } | { kind: 'interrupted' }> {
    if (params.signal.aborted) {
        return { kind: 'interrupted' }
    }
    let settled: { value: T } | undefined
    const outcome = await runTask({
        name: params.name,
        signal: params.signal,
        deps: params.deps,
        task: () => {
            const work = params.work()
            const effect: Effect.Effect<T, unknown> = Effect.isEffect(work)
                ? work
                : Effect.tryPromise({
                      try: () => work,
                      catch: (error) => error,
                  })
            return Effect.map(effect, (value) => {
                if (!params.signal.aborted) {
                    settled = { value }
                }
            })
        },
    })
    if (outcome.kind === 'interrupted' || params.signal.aborted) {
        return { kind: 'interrupted' }
    }
    if (outcome.kind === 'error') {
        throw outcome.error
    }
    if (outcome.kind === 'defect') {
        throw new Error(outcome.message)
    }
    if (!settled) {
        return { kind: 'interrupted' }
    }
    return { kind: 'value', value: settled.value }
}

/**
 * Consumes an async iterable inside a single interruptible viewer task.
 * Obtains the iterator via `[Symbol.asyncIterator]()` so RPC hybrids that
 * only implement `AsyncIterable` work uniformly across transports.
 */
export async function consumeAsyncIterable<T>(params: {
    name: string
    iterable: AsyncIterable<T>
    signal: AbortSignal
    deps: unknown
    onIterator: (iterator: AsyncIterator<T> | null) => void
    onItem: (item: T) => 'continue' | 'stop' | void
}): Promise<'completed' | 'interrupted'> {
    if (params.signal.aborted) {
        return 'interrupted'
    }
    const iterator = params.iterable[Symbol.asyncIterator]()
    params.onIterator(iterator)
    const outcome = await runViewerTask({
        name: params.name,
        signal: params.signal,
        deps: params.deps,
        work: async () => {
            try {
                for (;;) {
                    const step = await iterator.next()
                    if (params.signal.aborted) {
                        return
                    }
                    if (step.done) {
                        params.onIterator(null)
                        return
                    }
                    if (
                        params.onItem(step.value) === 'stop' ||
                        params.signal.aborted
                    ) {
                        return
                    }
                }
            } catch (error) {
                if (params.signal.aborted) {
                    return
                }
                throw error
            }
        },
    })
    return outcome.kind === 'interrupted' ? 'interrupted' : 'completed'
}

export function closeProviderIterator(params: {
    session: ActiveChatStreamSession
    onError: (error: unknown) => void
}): void {
    const iterator = params.session.providerIterator
    if (!iterator) {
        return
    }
    params.session.providerIterator = null
    const returnIterator = iterator.return
    if (!returnIterator) {
        return
    }
    try {
        void Promise.resolve(returnIterator.call(iterator)).catch((error) => {
            if (
                params.session.viewSignal.aborted &&
                isAbortError(error, params.session.viewSignal)
            ) {
                return
            }
            params.onError(error)
        })
    } catch (error) {
        if (
            params.session.viewSignal.aborted &&
            isAbortError(error, params.session.viewSignal)
        ) {
            return
        }
        params.onError(error)
    }
}
