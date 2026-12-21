import type {
    RpcCallOptions,
    RpcTransport,
    RpcRequest,
    RpcResponse,
    RpcEvent,
    RemoteCall,
    RegisteredModule,
} from '../types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { deserializeRpcError } from '../error-serialization'
import { getRpcAbortError, isAbortError, isAbortSignal } from '../index'
import { createWebExtensionRpcServerListener } from './web-extension-server'

const RPC_CALL_PORT_NAME = 'rpc-call:'
const DEFAULT_TIMEOUT_MS = 30000
const MISSING_RECEIVER_MESSAGE = 'could not establish connection'
const FATAL_RUNTIME_CHANNEL_ERROR_PATTERNS = [
    'extension context invalidated',
    'receiving end does not exist',
    MISSING_RECEIVER_MESSAGE,
    'message port closed',
    'disconnected port',
]

class RpcReceiverUnavailableError extends Error {}

function getRpcTransportErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

export function isFatalRpcRuntimeChannelError(error: unknown): boolean {
    const message = getRpcTransportErrorMessage(error).toLowerCase()
    return FATAL_RUNTIME_CHANNEL_ERROR_PATTERNS.some((pattern) =>
        message.includes(pattern),
    )
}

export interface WebExtensionRpcTransportOptions {
    defaultTimeoutMs?: number
    enableFatalRuntimeChannelCircuitBreaker?: boolean
    onError?: (
        error: unknown,
        context: {
            moduleName: string
            methodName?: string
            event?: string
        },
    ) => void
}

export class WebExtensionRpcTransport implements RpcTransport {
    registry: RpcTransport['registry'] = new Map()

    private isListening = false
    private fatalRuntimeChannelError: Error | null = null
    private onConnectListener: ((port: chrome.runtime.Port) => void) | undefined
    private onMessageListeners = new Set<
        (
            message: RpcEvent,
            sender: chrome.runtime.MessageSender,
        ) => boolean | Promise<unknown> | undefined
    >()

    constructor(private readonly options: WebExtensionRpcTransportOptions) {}

    private trace(
        _phase: string,
        _data: {
            id: string
            moduleName: string
            methodName: string
            attempt?: number
            tabId?: number
            timeoutMs?: number
            detail?: unknown
        },
    ): void {
        return
    }

    register(moduleName: string, implementation: RegisteredModule): void {
        if (!this.isListening) {
            this.setupListener()
            this.isListening = true
        }
        this.registry.set(moduleName, implementation)
    }

    unregister(moduleName: string): void {
        this.registry.delete(moduleName)
    }

    destroy(): void {
        if (this.onConnectListener) {
            chrome.runtime.onConnect.removeListener(this.onConnectListener)
            this.onConnectListener = undefined
        }
        for (const listener of this.onMessageListeners) {
            chrome.runtime.onMessage.removeListener(listener)
        }
        this.onMessageListeners.clear()
        this.isListening = false
        this.registry.clear()
        this.fatalRuntimeChannelError = null
    }

    isFatalRuntimeChannelCircuitOpen(): boolean {
        return this.fatalRuntimeChannelError != null
    }

    private shouldShortCircuitRuntimeChannel(
        options?: RpcCallOptions,
    ): boolean {
        return (
            this.options.enableFatalRuntimeChannelCircuitBreaker === true &&
            options?.tabId == null &&
            this.fatalRuntimeChannelError != null
        )
    }

    private maybeOpenRuntimeChannelCircuit(
        error: unknown,
        options?: RpcCallOptions,
    ): void {
        if (
            this.options.enableFatalRuntimeChannelCircuitBreaker !== true ||
            options?.tabId != null ||
            this.fatalRuntimeChannelError != null ||
            !isFatalRpcRuntimeChannelError(error)
        ) {
            return
        }

        this.fatalRuntimeChannelError =
            error instanceof Error ? error : new Error(String(error))
    }

    private createRejectedRemoteCall(error: Error): RemoteCall<unknown> {
        const rejected = Promise.reject(error) as RemoteCall<unknown>
        void rejected.catch(() => undefined)
        rejected[Symbol.asyncIterator] = () => ({
            next: () => Promise.reject(error),
            return: () => Promise.resolve({ value: undefined, done: true }),
        })
        return rejected
    }

    call: RpcTransport['call'] = (moduleName, methodName, args, options) => {
        const candidateSignal = options?.signal
        const signal = isAbortSignal(candidateSignal)
            ? candidateSignal
            : undefined
        if (signal?.aborted) {
            return this.createRejectedRemoteCall(getRpcAbortError(signal))
        }
        if (this.shouldShortCircuitRuntimeChannel(options)) {
            return this.createRejectedRemoteCall(this.fatalRuntimeChannelError!)
        }

        const id = generateUUID()
        const request: RpcRequest = {
            type: 'RPC_REQUEST',
            id,
            moduleName,
            methodName,
            args,
        }

        const maxRetries = options?.extraRetries ?? 3
        const retryDelayMs = 1000

        const makeCallAttempt = (
            attempt: number,
        ): {
            promise: Promise<unknown>
            sent: boolean
            cleanup: () => void
            getNext: () => Promise<IteratorResult<unknown>>
        } => {
            this.trace('attempt:start', {
                id,
                moduleName,
                methodName,
                attempt,
                tabId: options?.tabId,
            })

            let port: chrome.runtime.Port
            try {
                if (options?.tabId !== undefined) {
                    port = chrome.tabs.connect(options.tabId, {
                        name: `${RPC_CALL_PORT_NAME}${id}`,
                    })
                } else {
                    port = chrome.runtime.connect(undefined, {
                        name: `${RPC_CALL_PORT_NAME}${id}`,
                    })
                }
            } catch (error) {
                this.trace('attempt:connect-failed', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                    tabId: options?.tabId,
                    detail:
                        error instanceof Error ? error.message : String(error),
                })
                const err = new Error(
                    `Failed to connect to RPC target: ${error instanceof Error ? error.message : String(error)}`,
                )
                return {
                    promise: Promise.reject(err),
                    sent: false,
                    cleanup: () => {},
                    getNext: () => Promise.reject(err),
                }
            }

            const lastError = chrome.runtime.lastError
            if (lastError) {
                this.trace('attempt:connect-lastError', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                    tabId: options?.tabId,
                    detail: lastError.message,
                })
                const err = new Error(
                    `Failed to connect to RPC target: ${lastError.message}`,
                )
                return {
                    promise: Promise.reject(err),
                    sent: false,
                    cleanup: () => {},
                    getNext: () => Promise.reject(err),
                }
            }

            let promiseResolve: (value: unknown) => void
            let promiseReject: (reason?: unknown) => void
            const initialPromise = new Promise((resolve, reject) => {
                promiseResolve = resolve
                promiseReject = reject
            })

            const queue: unknown[] = []
            let blockingResolvers: {
                resolve: (value: IteratorResult<unknown>) => void
                reject: (reason?: unknown) => void
            }[] = []
            let hasError = false
            let error: unknown
            let isDone = false
            let timeoutId: ReturnType<typeof setTimeout> | null = null
            const timeoutMs =
                options?.timeoutMs ??
                this.options.defaultTimeoutMs ??
                DEFAULT_TIMEOUT_MS

            const clearTimeoutHandler = () => {
                if (timeoutId !== null) {
                    clearTimeout(timeoutId)
                    timeoutId = null
                }
            }

            const resetTimeout = () => {
                clearTimeoutHandler()
                if (timeoutMs === 0) return
                this.trace('timeout:reset', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                    timeoutMs,
                })
                timeoutId = setTimeout(() => {
                    this.trace('timeout:trigger', {
                        id,
                        moduleName,
                        methodName,
                        attempt,
                        timeoutMs,
                    })
                    handleError(
                        `RPC call timeout: ${moduleName}.${methodName} (${timeoutMs}ms)`,
                    )
                }, timeoutMs)
            }

            const cleanup = () => {
                clearTimeoutHandler()
                signal?.removeEventListener('abort', onAbort)
                this.trace('attempt:cleanup', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                })
                try {
                    port.disconnect()
                } catch (e) {
                    // Port may already be disconnected
                }
            }

            const handleError = (
                incomingError:
                    | string
                    | Error
                    | {
                          message: string
                          errorCode?: string
                      },
            ) => {
                if (hasError || isDone) return
                hasError = true
                const err =
                    incomingError instanceof Error ||
                    (typeof DOMException !== 'undefined' &&
                        incomingError instanceof DOMException)
                        ? incomingError
                        : typeof incomingError === 'string'
                          ? new Error(incomingError)
                          : deserializeRpcError(incomingError)
                error = err
                this.trace('attempt:error', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                    detail: err.message,
                })
                promiseReject(err)
                while (blockingResolvers.length > 0) {
                    const { reject } = blockingResolvers.shift()!
                    reject(err)
                }
                cleanup()
            }

            const onAbort = () => {
                handleError(getRpcAbortError(signal))
            }

            port.onDisconnect.addListener(() => {
                const disconnectError = chrome.runtime.lastError
                if (disconnectError) {
                    const errorMessage = disconnectError.message || ''
                    this.trace('attempt:disconnect', {
                        id,
                        moduleName,
                        methodName,
                        attempt,
                        detail: errorMessage,
                    })
                    const message = `Port disconnected: ${errorMessage}`
                    handleError(
                        errorMessage
                            .toLowerCase()
                            .includes(MISSING_RECEIVER_MESSAGE)
                            ? new RpcReceiverUnavailableError(message)
                            : new Error(message),
                    )
                } else {
                    this.trace('attempt:disconnect', {
                        id,
                        moduleName,
                        methodName,
                        attempt,
                        detail: 'unexpected',
                    })
                    handleError('Port disconnected unexpectedly')
                }
            })

            let resolvedFirst = false
            const processMessage = (response: RpcResponse) => {
                if (hasError || isDone) return

                this.trace('attempt:message', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                    detail: {
                        hasError: !!response.error,
                        stream: !!response.stream,
                        done: !!response.done,
                    },
                })

                if (response.error) {
                    handleError(response.error)
                    return
                }

                clearTimeoutHandler()

                if (!response.stream) {
                    isDone = true
                    this.trace('attempt:resolve', {
                        id,
                        moduleName,
                        methodName,
                        attempt,
                        detail: 'non-stream',
                    })
                    promiseResolve(response.result)
                    cleanup()
                    return
                }

                if (response.done) {
                    isDone = true
                    if (!resolvedFirst) {
                        resolvedFirst = true
                        this.trace('attempt:resolve', {
                            id,
                            moduleName,
                            methodName,
                            attempt,
                            detail: 'stream-done-first',
                        })
                        promiseResolve(undefined)
                    }
                    cleanup()
                } else {
                    queue.push(response.result)
                    if (!resolvedFirst) {
                        resolvedFirst = true
                        this.trace('attempt:resolve', {
                            id,
                            moduleName,
                            methodName,
                            attempt,
                            detail: 'stream-first-chunk',
                        })
                        promiseResolve(response.result)
                    }
                    resetTimeout()
                }

                while (queue.length > 0 && blockingResolvers.length > 0) {
                    const { resolve } = blockingResolvers.shift()!
                    const value = queue.shift()
                    resolve({ value, done: false })
                }
                if (isDone && blockingResolvers.length > 0) {
                    while (blockingResolvers.length > 0) {
                        const { resolve } = blockingResolvers.shift()!
                        resolve({ value: undefined, done: true })
                    }
                }
            }

            port.onMessage.addListener(processMessage)
            this.trace('attempt:listener-attached', {
                id,
                moduleName,
                methodName,
                attempt,
            })

            resetTimeout()

            if (signal) {
                if (signal.aborted) {
                    onAbort()
                    return {
                        promise: initialPromise,
                        sent: false,
                        cleanup,
                        getNext: () => Promise.reject(error),
                    }
                }
                signal.addEventListener('abort', onAbort, { once: true })
            }

            let sent = false
            try {
                port.postMessage(request)
                sent = true
                this.trace('attempt:postMessage-sent', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                    tabId: options?.tabId,
                })
                const postMessageError = chrome.runtime.lastError
                if (postMessageError) {
                    this.trace('attempt:postMessage-lastError', {
                        id,
                        moduleName,
                        methodName,
                        attempt,
                        detail: postMessageError.message,
                    })
                    handleError(
                        `Failed to send message to background worker: ${postMessageError.message}`,
                    )
                }
            } catch (error) {
                this.trace('attempt:postMessage-failed', {
                    id,
                    moduleName,
                    methodName,
                    attempt,
                    detail:
                        error instanceof Error ? error.message : String(error),
                })
                handleError(
                    `Failed to send message to background worker: ${error instanceof Error ? error.message : String(error)}`,
                )
            }

            return {
                promise: initialPromise,
                sent,
                cleanup,
                getNext: () => {
                    if (hasError) return Promise.reject(error)
                    if (queue.length > 0)
                        return Promise.resolve({
                            value: queue.shift(),
                            done: false,
                        })
                    if (isDone)
                        return Promise.resolve({ value: undefined, done: true })

                    return new Promise<IteratorResult<unknown>>(
                        (resolve, reject) => {
                            blockingResolvers.push({ resolve, reject })
                        },
                    )
                },
            }
        }

        let currentCleanup: (() => void) | undefined
        let currentGetNext: (() => Promise<IteratorResult<unknown>>) | undefined
        let getNextReadyResolve: () => void
        const getNextReady = new Promise<void>((resolve) => {
            getNextReadyResolve = resolve
        })
        let lastError: Error | undefined

        const finalPromise = new Promise((resolve, reject) => {
            const rejectAborted = (err?: unknown) => {
                const abortError =
                    (err instanceof Error ||
                        (typeof DOMException !== 'undefined' &&
                            err instanceof DOMException)) &&
                    isAbortError(err, signal)
                        ? err
                        : getRpcAbortError(signal)
                lastError = abortError
                currentGetNext = undefined
                getNextReadyResolve()
                reject(abortError)
            }

            ;(async () => {
                for (let attempt = 0; attempt <= maxRetries; attempt++) {
                    const { promise, sent, cleanup, getNext } =
                        makeCallAttempt(attempt)
                    currentCleanup = cleanup
                    currentGetNext = getNext

                    try {
                        const result = await promise
                        getNextReadyResolve()
                        resolve(result)
                        return
                    } catch (err) {
                        if (signal?.aborted) {
                            rejectAborted(err)
                            return
                        }
                        lastError = err as Error
                        const errorMessage = getRpcTransportErrorMessage(err)
                        this.trace('attempt:failed', {
                            id,
                            moduleName,
                            methodName,
                            attempt,
                            detail: errorMessage,
                        })
                        const isTransient =
                            errorMessage.includes('disconnected port') ||
                            errorMessage
                                .toLowerCase()
                                .includes(MISSING_RECEIVER_MESSAGE) ||
                            errorMessage.includes('message port closed')
                        // Only a connection failure proves non-delivery after postMessage returns.
                        const wasNotDelivered =
                            !sent || err instanceof RpcReceiverUnavailableError

                        if (
                            wasNotDelivered &&
                            isTransient &&
                            attempt < maxRetries
                        ) {
                            this.trace('attempt:retrying', {
                                id,
                                moduleName,
                                methodName,
                                attempt,
                                detail: { retryDelayMs, maxRetries },
                            })
                            await new Promise<void>((resolveDelay) => {
                                const onBackoffAbort = () => {
                                    clearTimeout(timer)
                                    resolveDelay()
                                }
                                const timer = setTimeout(() => {
                                    signal?.removeEventListener(
                                        'abort',
                                        onBackoffAbort,
                                    )
                                    resolveDelay()
                                }, retryDelayMs)
                                signal?.addEventListener(
                                    'abort',
                                    onBackoffAbort,
                                    { once: true },
                                )
                            })
                            if (signal?.aborted) {
                                rejectAborted()
                                return
                            }
                            continue
                        }

                        this.maybeOpenRuntimeChannelCircuit(err, options)
                        this.options.onError?.(err, { moduleName, methodName })
                        getNextReadyResolve()
                        this.trace('attempt:rejected-final', {
                            id,
                            moduleName,
                            methodName,
                            attempt,
                            detail: errorMessage,
                        })
                        reject(err)
                        return
                    }
                }
            })().catch(reject)
        })

        const hybrid = finalPromise as RemoteCall<unknown>
        hybrid[Symbol.asyncIterator] = () => {
            // Iterator consumers receive failures from next(), not this Promise.
            void finalPromise.catch(() => undefined)
            // Note: Currently, retries only apply to the initial request.
            // If a streaming connection fails halfway, it won't retry from the start.
            return {
                next: async () => {
                    await getNextReady
                    if (currentGetNext) {
                        return currentGetNext()
                    }
                    throw lastError || new Error('RPC connection failed')
                },
                return: () => {
                    currentCleanup?.()
                    return Promise.resolve({ value: undefined, done: true })
                },
            }
        }
        return hybrid
    }

    on: RpcTransport['on'] = (moduleName, event, handler) => {
        const listener = (
            message: RpcEvent,
            sender: chrome.runtime.MessageSender,
        ) => {
            if (
                message.type === 'RPC_EVENT' &&
                message.moduleName === moduleName &&
                message.event === event
            ) {
                try {
                    handler(...message.args)
                } catch (error) {
                    this.options.onError?.(error, { moduleName, event })
                }
            }
            // Explicitly return undefined to indicate we're not sending an async response
            // (oddity with how `runtime.onMessage` works in Chrome)
            return undefined
        }

        chrome.runtime.onMessage.addListener(listener)
        this.onMessageListeners.add(listener)

        return () => {
            chrome.runtime.onMessage.removeListener(listener)
            this.onMessageListeners.delete(listener)
        }
    }

    emit: RpcTransport['emit'] = async (moduleName, event, args) => {
        if (this.shouldShortCircuitRuntimeChannel()) {
            return
        }

        const message: RpcEvent = {
            type: 'RPC_EVENT',
            moduleName,
            event,
            args,
        }

        const promises: Promise<unknown>[] = []

        // Essentially: if being run from BG, broadcast message to all content-scripts + other ext scripts
        if (chrome.tabs) {
            const tabs = await new Promise<chrome.tabs.Tab[]>((resolve) => {
                chrome.tabs.query({}, resolve)
            })
            for (const tab of tabs) {
                if (tab.id) {
                    promises.push(
                        chrome.tabs.sendMessage(tab.id, message).catch(() => {
                            // Ignore errors if content script is not ready
                            // TODO: Maybe there's a better way to handle this
                        }),
                    )
                }
            }
        }

        promises.push(
            chrome.runtime.sendMessage(message).catch(() => {
                // Ignore errors if no listeners
            }),
        )

        await Promise.allSettled(promises)
    }

    private setupListener() {
        this.onConnectListener = createWebExtensionRpcServerListener({
            portNamePrefix: RPC_CALL_PORT_NAME,
            registry: this.registry,
            trace: (phase, data) => this.trace(phase, data),
            onError: this.options.onError,
        })
        chrome.runtime.onConnect.addListener(this.onConnectListener)
    }
}
