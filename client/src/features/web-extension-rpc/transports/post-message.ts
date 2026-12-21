import { generateUUID } from '@app/common/utils/generate-uuid'
import type { RpcContext } from '@/features/web-extension-rpc/rpc-context'
import type {
    RpcTransport,
    RpcRequest,
    RpcResponse,
    RpcEvent,
    RemoteCall,
    RegisteredModule,
} from '../types'
import { deserializeRpcError, serializeRpcError } from '../error-serialization'

export interface PostMessageRpcTransportOptions {
    sourceWindow: Window
    targetWindow: Window
    targetOrigin?: string
    expectedMessageOrigin?: string
    defaultContext?: Partial<RpcContext>
    messageScope?: {
        source: string
        frameId: string
    }
    /** Most calls that may wait for an answer at once. */
    maxPendingCalls?: number
}

type PendingCall = {
    resolve: (value: unknown) => void
    reject: (reason?: unknown) => void
    queue: unknown[]
    /** Size of each queued stream value, as JSON characters. */
    queueSizes: number[]
    blockingResolvers: {
        resolve: (value: IteratorResult<unknown>) => void
        reject: (reason?: unknown) => void
    }[]
    isDone: boolean
    failure?: { error: unknown }
    /** True once the caller iterates the call: only then may it stream. */
    expectsStream: boolean
    moduleName: string
    methodName: string
    timeout: ReturnType<typeof setTimeout> | null
}

/** Default cap on the number of calls waiting for an answer. */
const DEFAULT_MAX_PENDING_CALLS = 256
/** Per-call stream buffer limit, estimated by JSON string length. */
const MAX_STREAM_BUFFER_PER_CALL = 8 * 1024 * 1024
/** Total stream buffer limit, estimated by JSON string length. */
const MAX_STREAM_BUFFER_TOTAL = 32 * 1024 * 1024

function getJsonLength(value: unknown): number {
    try {
        return JSON.stringify(value)?.length ?? 0
    } catch {
        // A value JSON cannot write (e.g. a cycle) counts as too large.
        return Number.POSITIVE_INFINITY
    }
}

type RpcMessage = RpcRequest | RpcResponse | RpcEvent

type ScopedRpcMessage = {
    source: string
    frameId: string
    payload: RpcMessage
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object'
}

function isRpcMessage(value: unknown): value is RpcMessage {
    if (!isObject(value)) {
        return false
    }

    return (
        value.type === 'RPC_REQUEST' ||
        value.type === 'RPC_RESPONSE' ||
        value.type === 'RPC_EVENT'
    )
}

export class PostMessageRpcTransport implements RpcTransport {
    registry: RpcTransport['registry'] = new Map()
    private pendingCalls = new Map<string, PendingCall>()
    private bufferedStreamLength = 0
    private eventListeners = new Map<
        string,
        Set<(...args: unknown[]) => void>
    >()

    constructor(private options: PostMessageRpcTransportOptions) {
        this.options.sourceWindow.addEventListener(
            'message',
            this.handleMessage,
        )
    }

    private handleMessage = async (event: MessageEvent) => {
        if (
            this.options.messageScope &&
            event.source !== this.options.targetWindow
        ) {
            return
        }

        const expectedOrigin =
            this.options.expectedMessageOrigin ?? this.options.targetOrigin
        if (
            expectedOrigin &&
            expectedOrigin !== '*' &&
            event.origin !== expectedOrigin
        ) {
            return
        }

        const data = this.unwrapMessage(event.data)
        if (!data) return

        if (data.type === 'RPC_REQUEST') {
            await this.handleRequest(data as RpcRequest)
        } else if (data.type === 'RPC_RESPONSE') {
            this.handleResponse(data as RpcResponse)
        } else if (data.type === 'RPC_EVENT') {
            this.handleEvent(data as RpcEvent)
        }
    }

    private unwrapMessage(data: unknown): RpcMessage | null {
        const scope = this.options.messageScope
        if (!scope) {
            return isRpcMessage(data) ? data : null
        }

        if (!isObject(data)) {
            return null
        }

        const scopedMessage = data as Partial<ScopedRpcMessage>
        if (
            scopedMessage.source !== scope.source ||
            scopedMessage.frameId !== scope.frameId ||
            !isRpcMessage(scopedMessage.payload)
        ) {
            return null
        }

        return scopedMessage.payload
    }

    private wrapMessage(message: RpcMessage): RpcMessage | ScopedRpcMessage {
        const scope = this.options.messageScope
        if (!scope) {
            return message
        }

        return {
            source: scope.source,
            frameId: scope.frameId,
            payload: message,
        }
    }

    private async handleRequest(request: RpcRequest) {
        const module = this.registry.get(request.moduleName)
        if (!module) return

        const method = module[request.methodName]
        if (typeof method !== 'function') return

        const controller = new AbortController()

        try {
            const rpcContext = {
                signal: controller.signal,
                ...this.options.defaultContext,
            }

            // Create a context-bound version of the module so that 'this.rpcContext' can be used
            const contextualizedMethod = Object.create(module)
            contextualizedMethod.rpcContext = rpcContext

            const result = await method.apply(
                contextualizedMethod,
                request.args,
            )

            if (
                result &&
                typeof result === 'object' &&
                Symbol.asyncIterator in result
            ) {
                for await (const value of result as AsyncIterable<unknown>) {
                    this.sendResponse({
                        type: 'RPC_RESPONSE',
                        id: request.id,
                        result: value,
                        stream: true,
                        done: false,
                    })
                }
                this.sendResponse({
                    type: 'RPC_RESPONSE',
                    id: request.id,
                    stream: true,
                    done: true,
                })
            } else {
                this.sendResponse({
                    type: 'RPC_RESPONSE',
                    id: request.id,
                    result,
                })
            }
        } catch (error) {
            this.sendResponse({
                type: 'RPC_RESPONSE',
                id: request.id,
                ...serializeRpcError(error),
            })
        }
    }

    private failCall(id: string, error: unknown): void {
        const pending = this.pendingCalls.get(id)
        if (!pending) {
            return
        }
        pending.failure = { error }
        this.forgetCall(id, pending)
        pending.queue.length = 0
        pending.reject(error)
        for (const resolver of pending.blockingResolvers.splice(0)) {
            resolver.reject(error)
        }
    }

    private forgetCall(id: string, pending: PendingCall): void {
        this.pendingCalls.delete(id)
        this.releaseBuffered(pending, pending.queueSizes.length)
        if (pending.timeout != null) {
            clearTimeout(pending.timeout)
            pending.timeout = null
        }
    }

    private releaseBuffered(pending: PendingCall, count: number): void {
        for (const size of pending.queueSizes.splice(0, count)) {
            this.bufferedStreamLength -= size
        }
    }

    private handleResponse(response: RpcResponse) {
        if (typeof response.id !== 'string') return
        const pending = this.pendingCalls.get(response.id)
        if (!pending) return

        if (response.error) {
            this.failCall(response.id, deserializeRpcError(response.error))
            return
        }

        if (!response.stream) {
            this.forgetCall(response.id, pending)
            pending.resolve(response.result)
            return
        }

        // A call answered with a single value takes no stream.
        if (!pending.expectsStream) {
            this.failCall(
                response.id,
                new Error(
                    `Unexpected stream response: ${pending.moduleName}.${pending.methodName}`,
                ),
            )
            return
        }

        if (response.done) {
            pending.isDone = true
            if (pending.timeout != null) {
                clearTimeout(pending.timeout)
                pending.timeout = null
            }
            // A caller that awaits the call itself settles with the end.
            pending.resolve(undefined)
        } else {
            const size = getJsonLength(response.result)
            const bufferedForCall = pending.queueSizes.reduce(
                (total, itemSize) => total + itemSize,
                0,
            )
            if (
                bufferedForCall + size > MAX_STREAM_BUFFER_PER_CALL ||
                this.bufferedStreamLength + size > MAX_STREAM_BUFFER_TOTAL
            ) {
                this.failCall(
                    response.id,
                    new Error(
                        `Stream response too large: ${pending.moduleName}.${pending.methodName}`,
                    ),
                )
                return
            }
            pending.queue.push(response.result)
            pending.queueSizes.push(size)
            this.bufferedStreamLength += size
        }

        while (
            pending.queue.length > 0 &&
            pending.blockingResolvers.length > 0
        ) {
            const { resolve } = pending.blockingResolvers.shift()!
            this.releaseBuffered(pending, 1)
            resolve({ value: pending.queue.shift(), done: false })
        }

        if (pending.isDone) {
            for (const { resolve } of pending.blockingResolvers.splice(0)) {
                resolve({ value: undefined, done: true })
            }
        }

        if (pending.isDone && pending.queue.length === 0) {
            this.forgetCall(response.id, pending)
        }
    }

    private handleEvent(event: RpcEvent) {
        const key = `${event.moduleName}:${event.event}`
        const listeners = this.eventListeners.get(key)
        if (listeners) {
            listeners.forEach((handler) => handler(...event.args))
        }
    }

    private sendResponse(response: RpcResponse) {
        this.options.targetWindow.postMessage(
            this.wrapMessage(response),
            this.options.targetOrigin || '*',
        )
    }

    call: RpcTransport['call'] = (moduleName, methodName, args, options) => {
        const maxPendingCalls =
            this.options.maxPendingCalls ?? DEFAULT_MAX_PENDING_CALLS
        if (this.pendingCalls.size >= maxPendingCalls) {
            const error = new Error(
                `Too many RPC calls waiting: ${moduleName}.${methodName}`,
            )
            const rejected = Promise.reject(error) as RemoteCall<unknown>
            rejected[Symbol.asyncIterator] = () => ({
                next: () => Promise.reject(error),
            })
            return rejected
        }
        const id = generateUUID()
        const request: RpcRequest = {
            type: 'RPC_REQUEST',
            id,
            moduleName,
            methodName,
            args,
        }

        let promiseResolve: (value: unknown) => void
        let promiseReject: (reason?: unknown) => void
        const initialPromise = new Promise((resolve, reject) => {
            promiseResolve = resolve
            promiseReject = reject
        })

        const pendingCall: PendingCall = {
            resolve: promiseResolve!,
            reject: promiseReject!,
            queue: [],
            queueSizes: [],
            blockingResolvers: [],
            isDone: false,
            expectsStream: false,
            moduleName,
            methodName,
            timeout: null,
        }
        this.pendingCalls.set(id, pendingCall)

        try {
            this.options.targetWindow.postMessage(
                this.wrapMessage(request),
                this.options.targetOrigin || '*',
            )
        } catch (error) {
            this.forgetCall(id, pendingCall)
            throw error
        }
        if (options?.timeoutMs) {
            pendingCall.timeout = setTimeout(() => {
                this.failCall(
                    id,
                    new Error(`RPC call timeout: ${moduleName}.${methodName}`),
                )
            }, options.timeoutMs)
        }

        const hybrid = initialPromise as RemoteCall<unknown>
        hybrid[Symbol.asyncIterator] = () => {
            // Iterator consumers receive failures from next(), not this Promise.
            void initialPromise.catch(() => undefined)
            const pending = this.pendingCalls.get(id)
            if (pending) {
                pending.expectsStream = true
            }
            let closed = false
            return {
                next: () => {
                    if (closed) {
                        return Promise.resolve({ value: undefined, done: true })
                    }
                    const pending = this.pendingCalls.get(id)
                    if (!pending) {
                        closed = true
                        if (pendingCall.failure) {
                            return Promise.reject(pendingCall.failure.error)
                        }
                        return Promise.resolve({ value: undefined, done: true })
                    }
                    if (pending.queue.length > 0) {
                        this.releaseBuffered(pending, 1)
                        return Promise.resolve({
                            value: pending.queue.shift(),
                            done: false,
                        })
                    }
                    if (pending.isDone) {
                        this.forgetCall(id, pending)
                        return Promise.resolve({ value: undefined, done: true })
                    }
                    return new Promise((resolve, reject) => {
                        pending.blockingResolvers.push({ resolve, reject })
                    })
                },
                return: () => {
                    closed = true
                    const pending = this.pendingCalls.get(id)
                    if (pending) {
                        this.forgetCall(id, pending)
                        pending.queue.length = 0
                        pending.resolve(undefined)
                        for (const {
                            resolve,
                        } of pending.blockingResolvers.splice(0)) {
                            resolve({ value: undefined, done: true })
                        }
                    }
                    return Promise.resolve({ value: undefined, done: true })
                },
            }
        }

        return hybrid
    }

    /** Fails every call still waiting for an answer, e.g. after the peer left. */
    rejectPendingCalls(error: Error): void {
        for (const id of Array.from(this.pendingCalls.keys())) {
            this.failCall(id, error)
        }
    }

    register(moduleName: string, implementation: RegisteredModule): void {
        this.registry.set(moduleName, implementation)
    }

    unregister(moduleName: string): void {
        this.registry.delete(moduleName)
    }

    destroy(): void {
        this.options.sourceWindow.removeEventListener(
            'message',
            this.handleMessage,
        )
        this.registry.clear()
        this.rejectPendingCalls(new Error('RPC transport destroyed'))
        this.eventListeners.clear()
    }

    on(
        moduleName: string,
        eventName: string,
        handler: (...args: unknown[]) => void,
    ): () => void {
        const key = `${moduleName}:${eventName}`
        let listeners = this.eventListeners.get(key)
        if (!listeners) {
            listeners = new Set()
            this.eventListeners.set(key, listeners)
        }
        listeners.add(handler)

        return () => {
            listeners?.delete(handler)
            if (listeners?.size === 0) {
                this.eventListeners.delete(key)
            }
        }
    }

    emit(moduleName: string, event: string, args: unknown[]): Promise<void> {
        const message: RpcEvent = {
            type: 'RPC_EVENT',
            moduleName,
            event,
            args,
        }
        this.options.targetWindow.postMessage(
            this.wrapMessage(message),
            this.options.targetOrigin || '*',
        )
        return Promise.resolve()
    }
}
