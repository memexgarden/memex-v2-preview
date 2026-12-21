import type { RpcErrorResponse } from '@/features/core/utils/rpc-error-serialization'

export interface RpcContext {
    callingTabId?: number
    signal: AbortSignal
}

/**
 * Hybrid type: behaves like a Promise for scalar returns,
 * and like an AsyncIterable for streaming returns.
 */
export interface RemoteCall<T> extends Promise<T>, AsyncIterable<T> {}

export interface RpcCallOptions {
    /** Set to 0 to wait without an RPC timeout. */
    timeoutMs?: number
    tabId?: number
    extraRetries?: number
    /** Local-only cancellation signal; never sent across message boundaries. */
    signal?: AbortSignal
}

export interface RegisteredModule {
    [key: string]: (...args: unknown[]) => RemoteCall<unknown>
}

export interface RpcTransport {
    registry: Map<string, RegisteredModule>
    call(
        moduleName: string,
        methodName: string,
        args: unknown[],
        options?: RpcCallOptions,
    ): RemoteCall<unknown>
    register(moduleName: string, implementation: RegisteredModule): void
    unregister(moduleName: string): void
    destroy(): void
    on(
        moduleName: string,
        eventName: string,
        handler: (...args: unknown[]) => void,
    ): () => void
    emit(moduleName: string, event: string, args: unknown[]): Promise<void>
}

export interface RpcRequest {
    type: 'RPC_REQUEST'
    id: string
    moduleName: string
    methodName: string
    args: unknown[]
}

export interface RpcResponse extends RpcErrorResponse {
    type: 'RPC_RESPONSE'
    id: string
    result?: unknown
    /** Indicates a stream chunk */
    stream?: boolean
    done?: boolean
}

export type RpcEvent = {
    type: 'RPC_EVENT'
    moduleName: string
    event: string
    args: unknown[]
}
