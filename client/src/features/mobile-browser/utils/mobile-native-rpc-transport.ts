import {
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  type MobileContentScriptRpcCancelMessage,
  type MobileContentScriptRpcEventMessage,
  type MobileContentScriptRpcResponseMessage,
} from "@/features/mobile-browser/ui/mobile-browser-messages";
import { MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD } from "@app/common/features/mobile-browser/utils/page-bridge-protocol";
import {
  watchMobileRpcAbort,
  waitForMobileRpcResponse,
  type PendingCall,
} from "./mobile-native-rpc-pending";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  RegisteredModule,
  RemoteCall,
  RpcContext,
  RpcEvent,
  RpcRequest,
  RpcResponse,
  RpcTransport,
} from "@/features/web-extension-rpc/types";
import {
  containsRpcSignal,
  getRpcAbortError,
  isAbortSignal,
  rejectedRemoteCall,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import {
  deserializeRpcError,
  serializeRpcError,
} from "@/features/core/utils/rpc-error-serialization";
import {
  runMobileNativeRpcRequest,
  type ActiveMobileRpcRequest,
} from "./mobile-native-rpc-server";

interface ReactNativeWebViewBridge {
  postMessage(message: string): void;
}

type WindowWithReactNativeBridge = EventTarget & {
  ReactNativeWebView?: ReactNativeWebViewBridge;
};

/**
 * Ties relayed messages to the website view's document
 * (`MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD`): outbound messages carry the
 * document they belong to, and inbound ones of another document are dropped.
 */
export interface MobileRpcDocumentBinding {
  /** The current document, or null while there is none. */
  getDocumentKey(): string | null;
}

const DEFAULT_MAX_PENDING_CALLS = 64;
/** Most stream data one call buffers before it is read, in characters. */
const MAX_STREAM_BUFFER_PER_CALL = 8 * 1024 * 1024;
/** Most stream data all calls buffer together, in characters. */
const MAX_STREAM_BUFFER_TOTAL = 32 * 1024 * 1024;

function getJsonLength(value: unknown): number {
  return JSON.stringify(value)?.length ?? 0;
}

export class MobileNativeRpcTransport implements RpcTransport {
  registry: RpcTransport["registry"] = new Map();
  private pendingCalls = new Map<string, PendingCall>();
  private activeRequests = new Map<string, ActiveMobileRpcRequest>();
  private bufferedStreamLength = 0;
  private eventListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  private isListening = false;
  private isDestroyed = false;

  constructor(
    private sourceWindow: WindowWithReactNativeBridge = window,
    private options?: {
      defaultContext?: Partial<RpcContext>;
      documentBinding?: MobileRpcDocumentBinding;
      maxPendingCalls?: number;
      autoStart?: boolean;
    },
  ) {
    if (options?.autoStart !== false) {
      this.start();
    }
  }

  start(): void {
    if (this.isListening) {
      return;
    }
    this.isDestroyed = false;
    this.isListening = true;
    this.sourceWindow.addEventListener(
      MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
      this.handleNativeMessage,
    );
  }

  private handleNativeMessage = (event: Event) => {
    if (this.isDestroyed) {
      return;
    }
    const detail = (event as CustomEvent<unknown>).detail;

    if (!detail || typeof detail !== "object") {
      return;
    }

    const messageType = (detail as { type?: unknown }).type;
    if (
      messageType !== MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE &&
      messageType !== MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE &&
      messageType !== MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE &&
      messageType !== MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE
    ) {
      return;
    }
    const documentKey = (detail as Record<string, unknown>)[
      MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD
    ];
    const binding = this.options?.documentBinding;
    if (binding) {
      const currentDocumentKey = binding.getDocumentKey();
      if (currentDocumentKey == null || documentKey !== currentDocumentKey) {
        return;
      }
    }
    const boundDocumentKey = binding ? (documentKey as string) : null;

    if (messageType === MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE) {
      const message = detail as MobileContentScriptRpcResponseMessage;
      this.handleResponse(message.response as RpcResponse, boundDocumentKey);
      return;
    }

    if (messageType === MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE) {
      const message = detail as MobileContentScriptRpcEventMessage;
      this.handleEvent(message.event as RpcEvent);
      return;
    }

    if (messageType === MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE) {
      const message = detail as Partial<MobileContentScriptRpcCancelMessage>;
      if (typeof message.id === "string" && message.id.length > 0) {
        this.handleCancel(message.id, boundDocumentKey);
      }
      return;
    }

    if ("request" in detail) {
      const request = (detail as { request: RpcRequest }).request;
      void runMobileNativeRpcRequest({
        request,
        documentKey: boundDocumentKey,
        module: this.registry.get(request.moduleName),
        defaultContext: this.options?.defaultContext,
        activeRequests: this.activeRequests,
        sendResponse: (response) =>
          this.sendResponse(response, boundDocumentKey),
      });
    }
  };

  /**
   * Posts a relayed message. With a document binding it carries the
   * document it belongs to; without a document it is not sent.
   */
  private postToNative(
    message: Record<string, unknown>,
    documentKey: string | null,
  ): boolean {
    const bridge = this.sourceWindow.ReactNativeWebView;

    if (typeof bridge?.postMessage !== "function") {
      throw new Error("React Native WebView bridge is not available");
    }
    if (this.options?.documentBinding && documentKey == null) {
      return false;
    }

    const payload = JSON.stringify(
      documentKey == null
        ? message
        : {
            ...message,
            [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: documentKey,
          },
    );
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
    bridge.postMessage(payload);
    return true;
  }

  private getCurrentDocumentKey(): string | null {
    return this.options?.documentBinding?.getDocumentKey() ?? null;
  }

  private canSendForDocument(documentKey: string | null): boolean {
    if (this.isDestroyed) {
      return false;
    }
    if (!this.options?.documentBinding) {
      return true;
    }
    const current = this.getCurrentDocumentKey();
    return current != null && current === documentKey;
  }

  private sendResponse(
    response: RpcResponse,
    documentKey: string | null,
  ): void {
    if (!this.canSendForDocument(documentKey)) {
      return;
    }
    this.postToNative(
      {
        type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
        response,
      },
      documentKey,
    );
  }

  private sendCancel(id: string, documentKey: string | null): void {
    if (!this.canSendForDocument(documentKey)) {
      return;
    }
    try {
      this.postToNative(
        {
          type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
          id,
        },
        documentKey,
      );
    } catch {
      // Teardown can run after the WebView bridge is gone.
    }
  }

  private handleCancel(id: string, documentKey: string | null): void {
    const active = this.activeRequests.get(id);
    if (!active || active.documentKey !== documentKey) {
      return;
    }
    this.activeRequests.delete(id);
    active.controller.abort();
  }

  private cleanupPending(pending: PendingCall): void {
    clearTimeout(pending.timeout);
    pending.timeout = undefined;
    pending.cleanupAbort?.();
    pending.cleanupAbort = undefined;
  }

  /** Ends a call with an error and drops what it buffered. */
  private failCall(id: string, error: unknown): void {
    const pending = this.pendingCalls.get(id);
    if (!pending) {
      return;
    }
    this.pendingCalls.delete(id);
    this.cleanupPending(pending);
    this.releaseBuffered(pending, pending.queueSizes.length);
    pending.queue.length = 0;
    pending.failure = { error };
    pending.reject(error);
    for (const resolver of pending.blockingResolvers.splice(0)) {
      resolver.reject(error);
    }
  }

  private cancelPendingCall(
    id: string,
    error: Error,
    documentKey: string | null,
  ): void {
    if (!this.pendingCalls.has(id)) {
      return;
    }
    this.failCall(id, error);
    this.sendCancel(id, documentKey);
  }

  private releaseBuffered(pending: PendingCall, count: number): void {
    for (const size of pending.queueSizes.splice(0, count)) {
      this.bufferedStreamLength -= size;
    }
  }

  private handleResponse(
    response: RpcResponse,
    documentKey: string | null,
  ): void {
    const pending = this.pendingCalls.get(response.id);
    if (!pending || pending.documentKey !== documentKey) {
      return;
    }
    if (response.error) {
      this.failCall(response.id, deserializeRpcError(response.error));
      return;
    }

    if (!response.stream) {
      this.cleanupPending(pending);
      pending.isDone = true;
      pending.resolve(response.result);
      this.pendingCalls.delete(response.id);
      this.releaseBuffered(pending, pending.queueSizes.length);
      pending.queue.length = 0;
      for (const { resolve } of pending.blockingResolvers.splice(0)) {
        resolve({ value: undefined, done: true });
      }
      return;
    }

    // A call answered with a single value takes no stream.
    if (!pending.expectsStream) {
      this.failCall(
        response.id,
        new Error(
          `Unexpected stream response: ${pending.moduleName}.${pending.methodName}`,
        ),
      );
      return;
    }

    if (response.done) {
      pending.isDone = true;
      // A caller that awaits the call itself settles with the end.
      pending.resolve(undefined);
    } else {
      const size = getJsonLength(response.result);
      const bufferedForCall = pending.queueSizes.reduce(
        (total, itemSize) => total + itemSize,
        0,
      );
      if (
        bufferedForCall + size > MAX_STREAM_BUFFER_PER_CALL ||
        this.bufferedStreamLength + size > MAX_STREAM_BUFFER_TOTAL
      ) {
        this.failCall(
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
    }

    while (pending.queue.length > 0 && pending.blockingResolvers.length > 0) {
      const { resolve } = pending.blockingResolvers.shift()!;
      this.releaseBuffered(pending, 1);
      resolve({ value: pending.queue.shift(), done: false });
    }

    if (pending.isDone) {
      for (const { resolve } of pending.blockingResolvers.splice(0)) {
        resolve({ value: undefined, done: true });
      }
    }

    if (pending.isDone && pending.queue.length === 0) {
      this.cleanupPending(pending);
      this.pendingCalls.delete(response.id);
    }
  }

  private handleEvent(event: RpcEvent): void {
    const key = `${event.moduleName}:${event.event}`;
    const listeners = this.eventListeners.get(key);
    listeners?.forEach((handler) => handler(...event.args));
  }

  call: RpcTransport["call"] = (moduleName, methodName, args, options) => {
    const defaultSignal = isAbortSignal(this.options?.defaultContext?.signal)
      ? this.options.defaultContext.signal
      : undefined;
    const callerSignal = isAbortSignal(options?.signal)
      ? options.signal
      : undefined;
    const sources = [defaultSignal, callerSignal].filter(isAbortSignal);
    const aborted = sources.find((source) => source.aborted);
    if (aborted) {
      return rejectedRemoteCall(getRpcAbortError(aborted));
    }
    if (containsRpcSignal(args)) {
      return rejectedRemoteCall(
        new TypeError("Pass AbortSignal in RPC call options"),
      );
    }
    if (this.isDestroyed) {
      return rejectedRemoteCall(
        new Error("The native RPC transport was destroyed"),
      );
    }
    const maxPendingCalls =
      this.options?.maxPendingCalls ?? DEFAULT_MAX_PENDING_CALLS;
    const documentKey = this.getCurrentDocumentKey();
    if (
      this.pendingCalls.size >= maxPendingCalls ||
      (this.options?.documentBinding && documentKey == null)
    ) {
      const error = new Error(
        this.pendingCalls.size >= maxPendingCalls
          ? `Too many RPC calls waiting: ${moduleName}.${methodName}`
          : `No document for RPC call: ${moduleName}.${methodName}`,
      );
      return rejectedRemoteCall(error);
    }
    const id = generateUUID();
    const request: RpcRequest = {
      type: "RPC_REQUEST",
      id,
      moduleName,
      methodName,
      args,
    };

    const { initialPromise, resolve, reject } = waitForMobileRpcResponse();
    // The promise still rejects for callers that await it. An iterator
    // gets the same error through its pending or next read.
    void initialPromise.catch(() => undefined);

    const pending: PendingCall = {
      resolve,
      reject,
      queue: [],
      queueSizes: [],
      blockingResolvers: [],
      isDone: false,
      expectsStream: false,
      moduleName,
      methodName,
      documentKey,
    };

    pending.cleanupAbort = watchMobileRpcAbort(sources, (error) =>
      this.cancelPendingCall(id, error, documentKey),
    );
    this.pendingCalls.set(id, pending);
    try {
      this.postToNative(
        {
          type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
          request,
        },
        documentKey,
      );
    } catch (error) {
      this.failCall(id, error);
      throw error;
    }
    // The deadline also frees unread stream values if the caller leaves.
    if (options?.timeoutMs && this.pendingCalls.has(id)) {
      pending.timeout = setTimeout(() => {
        this.cancelPendingCall(
          id,
          new Error(`RPC call timeout: ${moduleName}.${methodName}`),
          documentKey,
        );
      }, options.timeoutMs);
    }

    const hybrid = initialPromise as RemoteCall<unknown>;
    hybrid[Symbol.asyncIterator] = () => {
      pending.expectsStream = true;
      return {
        next: () => {
          if (pending.failure) {
            return Promise.reject(pending.failure.error);
          }
          if (pending.queue.length > 0) {
            this.releaseBuffered(pending, 1);
            const value = pending.queue.shift();
            if (pending.isDone && pending.queue.length === 0) {
              this.cleanupPending(pending);
              this.pendingCalls.delete(id);
            }
            return Promise.resolve({ value, done: false });
          }
          if (pending.isDone) {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise((resolve, reject) => {
            pending.blockingResolvers.push({ resolve, reject });
          });
        },
        return: () => {
          if (this.pendingCalls.has(id)) {
            this.pendingCalls.delete(id);
            this.cleanupPending(pending);
            this.releaseBuffered(pending, pending.queueSizes.length);
            pending.queue.length = 0;
            pending.isDone = true;
            pending.resolve(undefined);
            for (const { resolve } of pending.blockingResolvers.splice(0)) {
              resolve({ value: undefined, done: true });
            }
            this.sendCancel(id, documentKey);
          }
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    };

    return hybrid;
  };

  /** A replacement document can already have calls of its own. */
  rejectPendingCalls(error: Error): void {
    const currentDocumentKey = this.getCurrentDocumentKey();
    for (const [id, pending] of this.pendingCalls) {
      if (
        this.isDestroyed ||
        !this.options?.documentBinding ||
        pending.documentKey !== currentDocumentKey
      ) {
        this.failCall(id, error);
      }
    }
    for (const [id, active] of Array.from(this.activeRequests.entries())) {
      if (
        !this.options?.documentBinding ||
        active.documentKey !== currentDocumentKey
      ) {
        this.activeRequests.delete(id);
        active.controller.abort(error);
      }
    }
  }

  register(moduleName: string, implementation: RegisteredModule): void {
    this.registry.set(moduleName, implementation);
  }

  unregister(moduleName: string): void {
    this.registry.delete(moduleName);
  }

  destroy(): void {
    for (const [id, pending] of this.pendingCalls) {
      this.sendCancel(id, pending.documentKey);
    }
    this.isDestroyed = true;
    this.isListening = false;
    this.sourceWindow.removeEventListener(
      MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
      this.handleNativeMessage,
    );
    const error = new Error("The native RPC transport was destroyed");
    for (const [id, active] of Array.from(this.activeRequests.entries())) {
      this.activeRequests.delete(id);
      // A bound page can still be waiting when its sidebar unmounts.
      if (
        active.documentKey &&
        active.documentKey === this.getCurrentDocumentKey()
      ) {
        try {
          this.postToNative(
            {
              type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
              response: {
                type: "RPC_RESPONSE",
                id,
                ...serializeRpcError(new Error("The page changed")),
              },
            },
            active.documentKey,
          );
        } catch {
          // The native view can already be gone.
        }
      }
      active.controller.abort(error);
    }
    this.registry.clear();
    this.rejectPendingCalls(error);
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
      if (listeners?.size === 0 && this.eventListeners.get(key) === listeners) {
        this.eventListeners.delete(key);
      }
    };
  }

  emit(moduleName: string, event: string, args: unknown[]): Promise<void> {
    if (containsRpcSignal(args)) {
      return Promise.reject(
        new TypeError("An RPC event cannot contain an AbortSignal"),
      );
    }
    this.postToNative(
      {
        type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
        event: {
          type: "RPC_EVENT",
          moduleName,
          event,
          args,
        },
      },
      this.getCurrentDocumentKey(),
    );
    return Promise.resolve();
  }
}
