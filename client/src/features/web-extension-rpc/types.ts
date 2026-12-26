import type { RpcErrorResponse } from "@/features/core/utils/rpc-error-serialization";

export interface RpcContext {
  callingTabId?: number;
  signal: AbortSignal;
}

/**
 * Hybrid type: behaves like a Promise for scalar returns,
 * and like an AsyncIterable for streaming returns.
 */
export interface RemoteCall<T> extends Promise<T>, AsyncIterable<T> {}

/**
 * Use client({ signal, extraRetries }).module.read(...args) or
 * module({ signal }).read(...args) for any number of business arguments.
 * Omit optional arguments as usual. An omitted signal keeps the client
 * default. An explicit undefined clears it. Direct calls still observe the
 * transport's default context. Only reads should use a caller signal.
 *
 * Legacy trailing options accept timeoutMs, tabId, extraRetries or repeatable, or
 * a real signal after at least one business argument. A lone { signal } is ambiguous.
 * Use the client form for that case. Ordinary signal fields (including
 * undefined) stay in the data. An AbortSignal in data rejects the call.
 */
export interface RpcCallOptions {
  /** Set to 0 to wait without an RPC timeout. */
  timeoutMs?: number;
  tabId?: number;
  /** Retries after non-delivery. Zero sends once. The extension defaults to three. */
  extraRetries?: number;
  /**
   * Only for a call that is safe to run twice, such as a read. The extension
   * then sends it again when its connection breaks before the answer.
   */
  repeatable?: boolean;
  /** Local-only cancellation signal; never sent across message boundaries. */
  signal?: AbortSignal;
}

export interface RegisteredModule {
  [key: string]: (...args: unknown[]) => RemoteCall<unknown>;
}

export interface RpcTransport {
  registry: Map<string, RegisteredModule>;
  call(
    moduleName: string,
    methodName: string,
    args: unknown[],
    options?: RpcCallOptions,
  ): RemoteCall<unknown>;
  register(moduleName: string, implementation: RegisteredModule): void;
  unregister(moduleName: string): void;
  destroy(): void;
  on(
    moduleName: string,
    eventName: string,
    handler: (...args: unknown[]) => void,
  ): () => void;
  emit(moduleName: string, event: string, args: unknown[]): Promise<void>;
}

export interface RpcRequest {
  type: "RPC_REQUEST";
  id: string;
  moduleName: string;
  methodName: string;
  args: unknown[];
}

export interface RpcResponse extends RpcErrorResponse {
  type: "RPC_RESPONSE";
  id: string;
  result?: unknown;
  /** Indicates a stream chunk */
  stream?: boolean;
  done?: boolean;
}

export type RpcEvent = {
  type: "RPC_EVENT";
  moduleName: string;
  event: string;
  args: unknown[];
};

export interface RpcCancel {
  type: "RPC_CANCEL";
  id: string;
}

interface RpcBrowserEvent<Args extends unknown[]> {
  addListener(listener: (...args: Args) => void): void;
  removeListener(listener: (...args: Args) => void): void;
}

/** The browser events that bring RPC calls and RPC events. */
export interface RpcRuntimeEvents {
  onConnect: RpcBrowserEvent<[port: chrome.runtime.Port]>;
  onMessage: RpcBrowserEvent<
    [message: RpcEvent, sender: chrome.runtime.MessageSender]
  >;
}
