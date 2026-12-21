import {
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
    type MobileContentScriptRpcEventMessage,
    type MobileContentScriptRpcResponseMessage,
} from '@/features/mobile-browser/ui/mobile-browser-messages'
import { MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD } from '@/features/mobile-browser/page-bridge/protocol'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type {
    RegisteredModule,
    RemoteCall,
    RpcContext,
    RpcEvent,
    RpcRequest,
    RpcResponse,
    RpcTransport,
} from '@/features/web-extension-rpc/types'
import {
    deserializeRpcError,
    serializeRpcError,
} from '@/features/core/utils/rpc-error-serialization'

interface ReactNativeWebViewBridge {
    postMessage(message: string): void
}

type WindowWithReactNativeBridge = Window & {
    ReactNativeWebView?: ReactNativeWebViewBridge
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
    timeout?: ReturnType<typeof setTimeout>
    /** True once the caller iterates the call: only then may it stream. */
    expectsStream: boolean
    moduleName: string
    methodName: string
    /** The document the call was sent to, with a document binding. */
    documentKey: string | null
}

/**
 * Ties relayed messages to the website view's document
 * (`MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD`): outbound messages carry the
 * document they belong to, and inbound ones of another document are dropped.
 */
export interface MobileRpcDocumentBinding {
    /** The current document, or null while there is none. */
    getDocumentKey(): string | null
}

const DEFAULT_MAX_PENDING_CALLS = 64
/** Most stream data one call buffers before it is read, in characters. */
const MAX_STREAM_BUFFER_PER_CALL = 8 * 1024 * 1024
/** Most stream data all calls buffer together, in characters. */
const MAX_STREAM_BUFFER_TOTAL = 32 * 1024 * 1024

function getJsonLength(value: unknown): number {
    return JSON.stringify(value)?.length ?? 0
}

export class MobileNativeRpcTransport implements RpcTransport {
    registry: RpcTransport['registry'] = new Map()
    private pendingCalls = new Map<string, PendingCall>()
    private bufferedStreamLength = 0
    private eventListeners = new Map<
        string,
        Set<(...args: unknown[]) => void>
    >()

    constructor(
        private sourceWindow: Window = window,
        private options?: {
            defaultContext?: Partial<RpcContext>
            documentBinding?: MobileRpcDocumentBinding
            maxPendingCalls?: number
            autoStart?: boolean
        },
    ) {
        if (options?.autoStart !== false) {
            this.start()
        }
    }

    start(): void {
        this.sourceWindow.addEventListener(
            MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
            this.handleNativeMessage,
        )
    }

    private handleNativeMessage = async (event: Event) => {
        const detail = (event as CustomEvent<unknown>).detail

        if (!detail || typeof detail !== 'object') {
            return
        }

        const messageType = (detail as { type?: unknown }).type
        if (
            messageType !== MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE &&
            messageType !== MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE &&
            messageType !== MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE
        ) {
            return
        }
        const documentKey = (detail as Record<string, unknown>)[
            MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD
        ]
        const binding = this.options?.documentBinding
        if (binding) {
            const currentDocumentKey = binding.getDocumentKey()
            if (
                currentDocumentKey == null ||
                documentKey !== currentDocumentKey
            ) {
                return
            }
        }

        if (messageType === MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE) {
            const message = detail as MobileContentScriptRpcResponseMessage
            this.handleResponse(
                message.response as RpcResponse,
                binding ? (documentKey as string) : null,
            )
            return
        }

        if (messageType === MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE) {
            const message = detail as MobileContentScriptRpcEventMessage
            this.handleEvent(message.event as RpcEvent)
            return
        }

        if ('request' in detail) {
            await this.handleRequest(
                (detail as { request: RpcRequest }).request,
                binding ? (documentKey as string) : null,
            )
        }
    }

    /**
     * Posts a relayed message. With a document binding it carries the
     * document it belongs to; without a document it is not sent.
     */
    private postToNative(
        message: Record<string, unknown>,
        documentKey: string | null,
    ): boolean {
        const bridge = (this.sourceWindow as WindowWithReactNativeBridge)
            .ReactNativeWebView

        if (typeof bridge?.postMessage !== 'function') {
            throw new Error('React Native WebView bridge is not available')
        }
        if (this.options?.documentBinding && documentKey == null) {
            return false
        }

        const payload = JSON.stringify(
            documentKey == null
                ? message
                : {
                      ...message,
                      [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: documentKey,
                  },
        )
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
        bridge.postMessage(payload)
        return true
    }

    private getCurrentDocumentKey(): string | null {
        return this.options?.documentBinding?.getDocumentKey() ?? null
    }

    private sendResponse(
        response: RpcResponse,
        documentKey: string | null,
    ): void {
        this.postToNative(
            {
                type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
                response,
            },
            documentKey,
        )
    }

    private async handleRequest(
        request: RpcRequest,
        documentKey: string | null,
    ): Promise<void> {
        const module = this.registry.get(request.moduleName)
        const method = module?.[request.methodName]

        // The caller waits for an answer, so an unknown call is answered too.
        if (!module || typeof method !== 'function') {
            this.sendResponse(
                {
                    type: 'RPC_RESPONSE',
                    id: request.id,
                    ...serializeRpcError(
                        new Error(
                            `Unknown RPC method: ${String(request.moduleName)}.${String(request.methodName)}`,
                        ),
                    ),
                },
                documentKey,
            )
            return
        }

        try {
            const controller = new AbortController()
            const rpcContext: RpcContext = {
                signal: controller.signal,
                ...this.options?.defaultContext,
            }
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
                    this.sendResponse(
                        {
                            type: 'RPC_RESPONSE',
                            id: request.id,
                            result: value,
                            stream: true,
                            done: false,
                        },
                        documentKey,
                    )
                }
                this.sendResponse(
                    {
                        type: 'RPC_RESPONSE',
                        id: request.id,
                        stream: true,
                        done: true,
                    },
                    documentKey,
                )
                return
            }

            this.sendResponse(
                {
                    type: 'RPC_RESPONSE',
                    id: request.id,
                    result,
                },
                documentKey,
            )
        } catch (error) {
            this.sendResponse(
                {
                    type: 'RPC_RESPONSE',
                    id: request.id,
                    ...serializeRpcError(error),
                },
                documentKey,
            )
        }
    }

    /** Ends a call with an error and drops what it buffered. */
    private failCall(id: string, error: unknown): void {
        const pending = this.pendingCalls.get(id)
        if (!pending) {
            return
        }
        this.pendingCalls.delete(id)
        clearTimeout(pending.timeout)
        this.releaseBuffered(pending, pending.queueSizes.length)
        pending.queue.length = 0
        pending.failure = { error }
        pending.reject(error)
        for (const resolver of pending.blockingResolvers.splice(0)) {
            resolver.reject(error)
        }
    }

    private releaseBuffered(pending: PendingCall, count: number): void {
        for (const size of pending.queueSizes.splice(0, count)) {
            this.bufferedStreamLength -= size
        }
    }

    private handleResponse(
        response: RpcResponse,
        documentKey: string | null,
    ): void {
        const pending = this.pendingCalls.get(response.id)
        if (!pending || pending.documentKey !== documentKey) {
            return
        }
        if (response.error) {
            this.failCall(response.id, deserializeRpcError(response.error))
            return
        }

        if (!response.stream) {
            clearTimeout(pending.timeout)
            pending.isDone = true
            pending.resolve(response.result)
            this.pendingCalls.delete(response.id)
            this.releaseBuffered(pending, pending.queueSizes.length)
            pending.queue.length = 0
            for (const { resolve } of pending.blockingResolvers.splice(0)) {
                resolve({ value: undefined, done: true })
            }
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
            clearTimeout(pending.timeout)
            this.pendingCalls.delete(response.id)
        }
    }

    private handleEvent(event: RpcEvent): void {
        const key = `${event.moduleName}:${event.event}`
        const listeners = this.eventListeners.get(key)
        listeners?.forEach((handler) => handler(...event.args))
    }

    call: RpcTransport['call'] = (moduleName, methodName, args, options) => {
        const maxPendingCalls =
            this.options?.maxPendingCalls ?? DEFAULT_MAX_PENDING_CALLS
        const documentKey = this.getCurrentDocumentKey()
        if (
            this.pendingCalls.size >= maxPendingCalls ||
            (this.options?.documentBinding && documentKey == null)
        ) {
            const error = new Error(
                this.pendingCalls.size >= maxPendingCalls
                    ? `Too many RPC calls waiting: ${moduleName}.${methodName}`
                    : `No document for RPC call: ${moduleName}.${methodName}`,
            )
            const rejected = Promise.reject(error) as RemoteCall<unknown>
            // An iterator-only caller receives the rejection through next().
            void rejected.catch(() => undefined)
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
        // The promise still rejects for callers that await it. An iterator
        // gets the same error through its pending or next read.
        void initialPromise.catch(() => undefined)

        const pending: PendingCall = {
            resolve: promiseResolve!,
            reject: promiseReject!,
            queue: [],
            queueSizes: [],
            blockingResolvers: [],
            isDone: false,
            expectsStream: false,
            moduleName,
            methodName,
            documentKey,
        }
        this.pendingCalls.set(id, pending)
        try {
            this.postToNative(
                {
                    type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
                    request,
                },
                documentKey,
            )
        } catch (error) {
            this.pendingCalls.delete(id)
            throw error
        }
        // The deadline also frees unread stream values if the caller leaves.
        if (options?.timeoutMs && this.pendingCalls.has(id)) {
            pending.timeout = setTimeout(() => {
                this.failCall(
                    id,
                    new Error(`RPC call timeout: ${moduleName}.${methodName}`),
                )
            }, options.timeoutMs)
        }

        const hybrid = initialPromise as RemoteCall<unknown>
        hybrid[Symbol.asyncIterator] = () => {
            pending.expectsStream = true
            return {
                next: () => {
                    if (pending.failure) {
                        return Promise.reject(pending.failure.error)
                    }
                    if (pending.queue.length > 0) {
                        this.releaseBuffered(pending, 1)
                        const value = pending.queue.shift()
                        if (pending.isDone && pending.queue.length === 0) {
                            clearTimeout(pending.timeout)
                            this.pendingCalls.delete(id)
                        }
                        return Promise.resolve({ value, done: false })
                    }
                    if (pending.isDone) {
                        return Promise.resolve({ value: undefined, done: true })
                    }
                    return new Promise((resolve, reject) => {
                        pending.blockingResolvers.push({ resolve, reject })
                    })
                },
                return: () => {
                    if (this.pendingCalls.has(id)) {
                        this.pendingCalls.delete(id)
                        clearTimeout(pending.timeout)
                        this.releaseBuffered(pending, pending.queueSizes.length)
                        pending.queue.length = 0
                        pending.isDone = true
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

    /** Fails every waiting call, e.g. when its document is gone. */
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
        this.sourceWindow.removeEventListener(
            MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
            this.handleNativeMessage,
        )
        this.registry.clear()
        this.rejectPendingCalls(
            new Error('The native RPC transport was destroyed'),
        )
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
        this.postToNative(
            {
                type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
                event: {
                    type: 'RPC_EVENT',
                    moduleName,
                    event,
                    args,
                },
            },
            this.getCurrentDocumentKey(),
        )
        return Promise.resolve()
    }
}
