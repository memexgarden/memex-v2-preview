import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  RpcTransport,
  RpcRequest,
  RpcResponse,
  RpcEvent,
  RpcCancel,
  RemoteCall,
  RegisteredModule,
  RpcContext,
} from "../../types";
import { deserializeRpcError } from "@app/common/features/core/utils/serialize-error";
import {
  containsRpcSignal,
  getRpcAbortError,
  isAbortSignal,
  rejectedRemoteCall,
} from "../web-extension-rpc";
import {
  runPostMessageRpcRequest,
  type ActivePostMessageRequest,
  type PostMessagePeer,
} from "./post-message-server";

export interface PostMessageRpcTransportOptions {
  sourceWindow: Window;
  targetWindow: Window;
  targetOrigin?: string;
  expectedMessageOrigin?: string;
  defaultContext?: Partial<RpcContext>;
  messageScope?: {
    source: string;
    frameId: string;
  };
  /** Most calls that may wait for an answer at once. */
  maxPendingCalls?: number;
}

type PendingCall = {
  resume?: (result: Effect.Effect<unknown, unknown>) => void;
  queue: unknown[];
  /** Size of each queued stream value, as JSON characters. */
  queueSizes: number[];
  blockingResolvers: {
    resolve: (value: IteratorResult<unknown>) => void;
    reject: (reason?: unknown) => void;
  }[];
  failure?: { error: unknown };
  /** True once the caller iterates the call: only then may it stream. */
  expectsStream: boolean;
  moduleName: string;
  methodName: string;
  timeout: ReturnType<typeof setTimeout> | null;
  releaseSignal: (() => void) | null;
};

/** Default cap on the number of calls waiting for an answer. */
const DEFAULT_MAX_PENDING_CALLS = 256;
/** Per-call stream buffer limit, estimated by JSON string length. */
const MAX_STREAM_BUFFER_PER_CALL = 8 * 1024 * 1024;
/** Total stream buffer limit, estimated by JSON string length. */
const MAX_STREAM_BUFFER_TOTAL = 32 * 1024 * 1024;

function getJsonLength(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    // A value JSON cannot write (e.g. a cycle) counts as too large.
    return Number.POSITIVE_INFINITY;
  }
}

type RpcMessage = RpcRequest | RpcResponse | RpcEvent | RpcCancel;

type ScopedRpcMessage = {
  source: string;
  frameId: string;
  payload: RpcMessage;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object";
}

function isRpcMessage(value: unknown): value is RpcMessage {
  if (!isObject(value)) {
    return false;
  }

  return (
    value.type === "RPC_REQUEST" ||
    value.type === "RPC_RESPONSE" ||
    value.type === "RPC_EVENT" ||
    value.type === "RPC_CANCEL"
  );
}

export class PostMessageRpcTransport implements RpcTransport {
  registry: RpcTransport["registry"] = new Map();
  private pendingCalls = new Map<string, PendingCall>();
  private activeRequests = new Map<string, ActivePostMessageRequest>();
  private bufferedStreamLength = 0;
  private eventListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  private isDestroyed = false;

  constructor(private options: PostMessageRpcTransportOptions) {
    this.options.sourceWindow.addEventListener("message", this.handleMessage);
  }

  private handleMessage = (event: MessageEvent) => {
    if (event.source !== this.options.targetWindow) {
      return;
    }

    const expectedOrigin =
      this.options.expectedMessageOrigin ?? this.options.targetOrigin;
    if (
      expectedOrigin &&
      expectedOrigin !== "*" &&
      event.origin !== expectedOrigin
    ) {
      return;
    }

    const data = this.unwrapMessage(event.data);
    if (!data) return;

    if (data.type === "RPC_REQUEST") {
      this.handleRequest(data, {
        source: event.source,
        origin: event.origin,
      });
    } else if (data.type === "RPC_RESPONSE") {
      this.handleResponse(data);
    } else if (data.type === "RPC_EVENT") {
      this.handleEvent(data);
    } else if (data.type === "RPC_CANCEL") {
      this.handleCancel(data, {
        source: event.source,
        origin: event.origin,
      });
    }
  };

  private unwrapMessage(data: unknown): RpcMessage | null {
    const scope = this.options.messageScope;
    if (!scope) {
      return isRpcMessage(data) ? data : null;
    }

    if (!isObject(data)) {
      return null;
    }

    const scopedMessage = data as Partial<ScopedRpcMessage>;
    if (
      scopedMessage.source !== scope.source ||
      scopedMessage.frameId !== scope.frameId ||
      !isRpcMessage(scopedMessage.payload)
    ) {
      return null;
    }

    return scopedMessage.payload;
  }

  private wrapMessage(message: RpcMessage): RpcMessage | ScopedRpcMessage {
    const scope = this.options.messageScope;
    if (!scope) {
      return message;
    }

    return {
      source: scope.source,
      frameId: scope.frameId,
      payload: message,
    };
  }

  private handleCancel(cancel: RpcCancel, peer: PostMessagePeer): void {
    if (typeof cancel.id !== "string" || cancel.id.length === 0) {
      return;
    }
    const active = this.activeRequests.get(cancel.id);
    if (
      !active ||
      active.peer.source !== peer.source ||
      active.peer.origin !== peer.origin
    ) {
      return;
    }
    active.abort();
  }

  private handleRequest(request: RpcRequest, peer: PostMessagePeer): void {
    runPostMessageRpcRequest({
      request,
      peer,
      registry: this.registry,
      activeRequests: this.activeRequests,
      defaultContext: this.options.defaultContext,
      sendResponse: (response) => this.sendResponse(response),
    });
  }

  private cancelCall(id: string, error: unknown): void {
    const pending = this.pendingCalls.get(id);
    if (!pending) {
      return;
    }
    this.failCall(id, error);
    this.sendCancel(id);
  }

  private failCall(id: string, error: unknown): void {
    const pending = this.pendingCalls.get(id);
    if (!pending) {
      return;
    }
    pending.failure = { error };
    this.settleCall(id, pending, Effect.fail(error));
    this.discardBuffered(pending);
    for (const resolver of pending.blockingResolvers.splice(0)) {
      resolver.reject(error);
    }
  }

  private settleCall(
    id: string,
    pending: PendingCall,
    result: Effect.Effect<unknown, unknown>,
  ): void {
    this.pendingCalls.delete(id);
    if (pending.timeout != null) {
      clearTimeout(pending.timeout);
      pending.timeout = null;
    }
    if (pending.releaseSignal) {
      const release = pending.releaseSignal;
      pending.releaseSignal = null;
      release();
    }
    pending.resume?.(result);
    delete pending.resume;
  }

  private discardBuffered(pending: PendingCall): void {
    this.releaseBuffered(pending, pending.queueSizes.length);
    pending.queue.length = 0;
  }

  private releaseBuffered(pending: PendingCall, count: number): void {
    for (const size of pending.queueSizes.splice(0, count)) {
      this.bufferedStreamLength -= size;
    }
  }

  private handleResponse(response: RpcResponse) {
    if (typeof response.id !== "string") return;
    const pending = this.pendingCalls.get(response.id);
    if (!pending) return;

    if (response.error) {
      this.failCall(response.id, deserializeRpcError(response.error));
      return;
    }

    if (!response.stream || (pending.expectsStream && response.done)) {
      this.settleCall(
        response.id,
        pending,
        Effect.succeed(response.stream ? undefined : response.result),
      );
      for (const { resolve } of pending.blockingResolvers.splice(0)) {
        resolve({ value: undefined, done: true });
      }
      return;
    }

    // A call answered with a single value takes no stream.
    if (!pending.expectsStream) {
      this.cancelCall(
        response.id,
        new Error(
          `Unexpected stream response: ${pending.moduleName}.${pending.methodName}`,
        ),
      );
      return;
    }

    const size = getJsonLength(response.result);
    const bufferedForCall = pending.queueSizes.reduce(
      (total, itemSize) => total + itemSize,
      0,
    );
    if (
      bufferedForCall + size > MAX_STREAM_BUFFER_PER_CALL ||
      this.bufferedStreamLength + size > MAX_STREAM_BUFFER_TOTAL
    ) {
      this.cancelCall(
        response.id,
        new Error(
          `Stream response too large: ${pending.moduleName}.${pending.methodName}`,
        ),
      );
      return;
    }
    pending.queue.push(response.result);
    pending.queueSizes.push(size);
    this.bufferedStreamLength += size;

    while (pending.queue.length > 0 && pending.blockingResolvers.length > 0) {
      const { resolve } = pending.blockingResolvers.shift()!;
      this.releaseBuffered(pending, 1);
      resolve({ value: pending.queue.shift(), done: false });
    }
  }

  private handleEvent(event: RpcEvent) {
    const key = `${event.moduleName}:${event.event}`;
    const listeners = this.eventListeners.get(key);
    if (listeners) {
      listeners.forEach((handler) => handler(...event.args));
    }
  }

  private sendResponse(response: RpcResponse) {
    if (containsRpcSignal([response.result])) {
      throw new TypeError("An RPC response cannot contain an AbortSignal");
    }
    this.options.targetWindow.postMessage(
      this.wrapMessage(response),
      this.options.targetOrigin || "*",
    );
  }

  private sendCancel(id: string): void {
    const cancel: RpcCancel = { type: "RPC_CANCEL", id };
    try {
      this.options.targetWindow.postMessage(
        this.wrapMessage(cancel),
        this.options.targetOrigin || "*",
      );
    } catch {
      // Peer window may already be closed or detached.
    }
  }

  call: RpcTransport["call"] = (moduleName, methodName, args, options) => {
    if (this.isDestroyed) {
      return rejectedRemoteCall(new Error("RPC transport destroyed"));
    }
    const sources = [
      this.options.defaultContext?.signal,
      options?.signal,
    ].filter(isAbortSignal);
    const preAborted = sources.find((source) => source.aborted);
    if (preAborted) {
      return rejectedRemoteCall(getRpcAbortError(preAborted));
    }
    if (containsRpcSignal(args)) {
      return rejectedRemoteCall(
        new TypeError("Pass AbortSignal in RPC call options"),
      );
    }
    const maxPendingCalls =
      this.options.maxPendingCalls ?? DEFAULT_MAX_PENDING_CALLS;
    if (this.pendingCalls.size >= maxPendingCalls) {
      return rejectedRemoteCall(
        new Error(`Too many RPC calls waiting: ${moduleName}.${methodName}`),
      );
    }
    const id = generateUUID();
    const request: RpcRequest = {
      type: "RPC_REQUEST",
      id,
      moduleName,
      methodName,
      args,
    };

    const pendingCall: PendingCall = {
      queue: [],
      queueSizes: [],
      blockingResolvers: [],
      expectsStream: false,
      moduleName,
      methodName,
      timeout: null,
      releaseSignal: null,
    };
    const response = Effect.callback<unknown, unknown>((resume) => {
      pendingCall.resume = resume;
      this.pendingCalls.set(id, pendingCall);

      if (sources.length > 0) {
        const release = new AbortController();
        const combined = combineSignals(...sources, release.signal);
        const onAbort = () => {
          if (release.signal.aborted) {
            return;
          }
          this.cancelCall(id, getRpcAbortError(combined));
        };
        combined.addEventListener("abort", onAbort, { once: true });
        pendingCall.releaseSignal = () => {
          combined.removeEventListener("abort", onAbort);
          release.abort();
        };
      }

      try {
        this.options.targetWindow.postMessage(
          this.wrapMessage(request),
          this.options.targetOrigin || "*",
        );
      } catch (error) {
        this.failCall(id, error);
        return;
      }
      if (options?.timeoutMs) {
        pendingCall.timeout = setTimeout(() => {
          this.cancelCall(
            id,
            new Error(`RPC call timeout: ${moduleName}.${methodName}`),
          );
        }, options.timeoutMs);
      }
    });
    const initialPromise = Effect.runPromise(response);
    const hybrid = initialPromise as RemoteCall<unknown>;
    hybrid[Symbol.asyncIterator] = () => {
      // Iterator consumers receive failures from next(), not this Promise.
      void initialPromise.catch(() => undefined);
      const pending = this.pendingCalls.get(id);
      if (pending) {
        pending.expectsStream = true;
      }
      let closed = false;
      return {
        next: () => {
          if (closed) {
            return Promise.resolve({ value: undefined, done: true });
          }
          const pending = pendingCall;
          if (pending.failure) {
            closed = true;
            return Promise.reject(pending.failure.error);
          }
          if (pending.queue.length > 0) {
            this.releaseBuffered(pending, 1);
            return Promise.resolve({
              value: pending.queue.shift(),
              done: false,
            });
          }
          if (!this.pendingCalls.has(id)) {
            closed = true;
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise((resolve, reject) => {
            pending.blockingResolvers.push({ resolve, reject });
          });
        },
        return: () => {
          closed = true;
          this.discardBuffered(pendingCall);
          const pending = this.pendingCalls.get(id);
          if (pending) {
            this.settleCall(id, pending, Effect.void);
            for (const { resolve } of pending.blockingResolvers.splice(0)) {
              resolve({ value: undefined, done: true });
            }
            this.sendCancel(id);
          }
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    };

    return hybrid;
  };

  /** Fails every call still waiting for an answer, e.g. after the peer left. */
  rejectPendingCalls(error: Error): void {
    for (const id of Array.from(this.pendingCalls.keys())) {
      this.cancelCall(id, error);
    }
  }

  /** Aborts every active incoming request, e.g. after the peer left. */
  cancelActiveRequests(): void {
    for (const active of Array.from(this.activeRequests.values())) {
      active.abort();
    }
  }

  register(moduleName: string, implementation: RegisteredModule): void {
    this.registry.set(moduleName, implementation);
  }

  unregister(moduleName: string): void {
    this.registry.delete(moduleName);
  }

  destroy(): void {
    if (this.isDestroyed) {
      return;
    }
    this.isDestroyed = true;
    this.options.sourceWindow.removeEventListener(
      "message",
      this.handleMessage,
    );
    this.cancelActiveRequests();
    this.rejectPendingCalls(new Error("RPC transport destroyed"));
    this.registry.clear();
    this.eventListeners.clear();
  }

  on(
    moduleName: string,
    eventName: string,
    handler: (...args: unknown[]) => void,
  ): () => void {
    const key = `${moduleName}:${eventName}`;
    let listeners = this.eventListeners.get(key);
    if (!listeners) {
      listeners = new Set();
      this.eventListeners.set(key, listeners);
    }
    listeners.add(handler);

    return () => {
      listeners?.delete(handler);
      if (listeners?.size === 0) {
        this.eventListeners.delete(key);
      }
    };
  }

  emit(moduleName: string, event: string, args: unknown[]): Promise<void> {
    const message: RpcEvent = {
      type: "RPC_EVENT",
      moduleName,
      event,
      args,
    };
    this.options.targetWindow.postMessage(
      this.wrapMessage(message),
      this.options.targetOrigin || "*",
    );
    return Promise.resolve();
  }
}
