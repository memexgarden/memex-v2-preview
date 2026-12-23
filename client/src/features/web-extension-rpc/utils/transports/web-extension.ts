import type {
  RpcCallOptions,
  RpcTransport,
  RpcRequest,
  RpcEvent,
  RemoteCall,
  RegisteredModule,
} from "../../types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  getRpcAbortError,
  isAbortError,
  isAbortSignal,
} from "../web-extension-rpc";
import {
  MISSING_RECEIVER_MESSAGE,
  RPC_CALL_PORT_NAME,
  RpcReceiverUnavailableError,
  startWebExtensionRpcCallAttempt,
} from "../web-extension-rpc-call-attempt";
import { createWebExtensionRpcServerListener } from "./web-extension-server";

const DEFAULT_TIMEOUT_MS = 30000;
const FATAL_RUNTIME_CHANNEL_ERROR_PATTERNS = [
  "extension context invalidated",
  "receiving end does not exist",
  MISSING_RECEIVER_MESSAGE,
  "message port closed",
  "disconnected port",
];

function getRpcTransportErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isFatalRpcRuntimeChannelError(error: unknown): boolean {
  const message = getRpcTransportErrorMessage(error).toLowerCase();
  return FATAL_RUNTIME_CHANNEL_ERROR_PATTERNS.some((pattern) =>
    message.includes(pattern),
  );
}

export interface WebExtensionRpcTransportOptions {
  defaultTimeoutMs?: number;
  enableFatalRuntimeChannelCircuitBreaker?: boolean;
  onError?: (
    error: unknown,
    context: {
      moduleName: string;
      methodName?: string;
      event?: string;
    },
  ) => void;
}

export class WebExtensionRpcTransport implements RpcTransport {
  registry: RpcTransport["registry"] = new Map();

  private isListening = false;
  private fatalRuntimeChannelError: Error | null = null;
  private onConnectListener: ((port: chrome.runtime.Port) => void) | undefined;
  private onMessageListeners = new Set<
    (
      message: RpcEvent,
      sender: chrome.runtime.MessageSender,
    ) => boolean | Promise<unknown> | undefined
  >();

  constructor(private readonly options: WebExtensionRpcTransportOptions) {}

  private trace(
    _phase: string,
    _data: {
      id: string;
      moduleName: string;
      methodName: string;
      attempt?: number;
      tabId?: number;
      timeoutMs?: number;
      detail?: unknown;
    },
  ): void {
    return;
  }

  register(moduleName: string, implementation: RegisteredModule): void {
    if (!this.isListening) {
      this.setupListener();
      this.isListening = true;
    }
    this.registry.set(moduleName, implementation);
  }

  unregister(moduleName: string): void {
    this.registry.delete(moduleName);
  }

  destroy(): void {
    if (this.onConnectListener) {
      chrome.runtime.onConnect.removeListener(this.onConnectListener);
      this.onConnectListener = undefined;
    }
    for (const listener of this.onMessageListeners) {
      chrome.runtime.onMessage.removeListener(listener);
    }
    this.onMessageListeners.clear();
    this.isListening = false;
    this.registry.clear();
    this.fatalRuntimeChannelError = null;
  }

  isFatalRuntimeChannelCircuitOpen(): boolean {
    return this.fatalRuntimeChannelError != null;
  }

  private shouldShortCircuitRuntimeChannel(options?: RpcCallOptions): boolean {
    return (
      this.options.enableFatalRuntimeChannelCircuitBreaker === true &&
      options?.tabId == null &&
      this.fatalRuntimeChannelError != null
    );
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
      return;
    }

    this.fatalRuntimeChannelError =
      error instanceof Error ? error : new Error(String(error));
  }

  private createRejectedRemoteCall(error: Error): RemoteCall<unknown> {
    const rejected = Promise.reject(error) as RemoteCall<unknown>;
    void rejected.catch(() => undefined);
    rejected[Symbol.asyncIterator] = () => ({
      next: () => Promise.reject(error),
      return: () => Promise.resolve({ value: undefined, done: true }),
    });
    return rejected;
  }

  call: RpcTransport["call"] = (moduleName, methodName, args, options) => {
    const candidateSignal = options?.signal;
    const signal = isAbortSignal(candidateSignal) ? candidateSignal : undefined;
    if (signal?.aborted) {
      return this.createRejectedRemoteCall(getRpcAbortError(signal));
    }
    if (this.shouldShortCircuitRuntimeChannel(options)) {
      return this.createRejectedRemoteCall(this.fatalRuntimeChannelError!);
    }

    const id = generateUUID();
    const request: RpcRequest = {
      type: "RPC_REQUEST",
      id,
      moduleName,
      methodName,
      args,
    };

    const maxRetries = options?.extraRetries ?? 3;
    const retryDelayMs = 1000;

    let currentCleanup: (() => void) | undefined;
    let currentGetNext: (() => Promise<IteratorResult<unknown>>) | undefined;
    let getNextReadyResolve: () => void;
    const getNextReady = new Promise<void>((resolve) => {
      getNextReadyResolve = resolve;
    });
    let lastError: Error | undefined;

    const finalPromise = new Promise((resolve, reject) => {
      const rejectAborted = (err?: unknown) => {
        const abortError =
          (err instanceof Error ||
            (typeof DOMException !== "undefined" &&
              err instanceof DOMException)) &&
          isAbortError(err, signal)
            ? err
            : getRpcAbortError(signal);
        lastError = abortError;
        currentGetNext = undefined;
        getNextReadyResolve();
        reject(abortError);
      };

      (async () => {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          const { promise, sent, cleanup, getNext } =
            startWebExtensionRpcCallAttempt({
              request,
              attempt,
              tabId: options?.tabId,
              signal,
              timeoutMs:
                options?.timeoutMs ??
                this.options.defaultTimeoutMs ??
                DEFAULT_TIMEOUT_MS,
              trace: (phase, data) => this.trace(phase, data),
            });
          currentCleanup = cleanup;
          currentGetNext = getNext;

          try {
            const result = await promise;
            getNextReadyResolve();
            resolve(result);
            return;
          } catch (err) {
            if (signal?.aborted) {
              rejectAborted(err);
              return;
            }
            lastError = err as Error;
            const errorMessage = getRpcTransportErrorMessage(err);
            this.trace("attempt:failed", {
              id,
              moduleName,
              methodName,
              attempt,
              detail: errorMessage,
            });
            const isTransient =
              errorMessage.includes("disconnected port") ||
              errorMessage.toLowerCase().includes(MISSING_RECEIVER_MESSAGE) ||
              errorMessage.includes("message port closed");
            // Only a connection failure proves non-delivery after postMessage returns.
            const wasNotDelivered =
              !sent || err instanceof RpcReceiverUnavailableError;

            if (wasNotDelivered && isTransient && attempt < maxRetries) {
              this.trace("attempt:retrying", {
                id,
                moduleName,
                methodName,
                attempt,
                detail: { retryDelayMs, maxRetries },
              });
              await new Promise<void>((resolveDelay) => {
                const onBackoffAbort = () => {
                  clearTimeout(timer);
                  resolveDelay();
                };
                const timer = setTimeout(() => {
                  signal?.removeEventListener("abort", onBackoffAbort);
                  resolveDelay();
                }, retryDelayMs);
                signal?.addEventListener("abort", onBackoffAbort, {
                  once: true,
                });
              });
              if (signal?.aborted) {
                rejectAborted();
                return;
              }
              continue;
            }

            this.maybeOpenRuntimeChannelCircuit(err, options);
            this.options.onError?.(err, { moduleName, methodName });
            getNextReadyResolve();
            this.trace("attempt:rejected-final", {
              id,
              moduleName,
              methodName,
              attempt,
              detail: errorMessage,
            });
            reject(err);
            return;
          }
        }
      })().catch(reject);
    });

    const hybrid = finalPromise as RemoteCall<unknown>;
    hybrid[Symbol.asyncIterator] = () => {
      // Iterator consumers receive failures from next(), not this Promise.
      void finalPromise.catch(() => undefined);
      // Note: Currently, retries only apply to the initial request.
      // If a streaming connection fails halfway, it won't retry from the start.
      return {
        next: async () => {
          await getNextReady;
          if (currentGetNext) {
            return currentGetNext();
          }
          throw lastError || new Error("RPC connection failed");
        },
        return: () => {
          currentCleanup?.();
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    };
    return hybrid;
  };

  on: RpcTransport["on"] = (moduleName, event, handler) => {
    const listener = (
      message: RpcEvent,
      sender: chrome.runtime.MessageSender,
    ) => {
      if (
        message.type === "RPC_EVENT" &&
        message.moduleName === moduleName &&
        message.event === event
      ) {
        try {
          handler(...message.args);
        } catch (error) {
          this.options.onError?.(error, { moduleName, event });
        }
      }
      // Explicitly return undefined to indicate we're not sending an async response
      // (oddity with how `runtime.onMessage` works in Chrome)
      return undefined;
    };

    chrome.runtime.onMessage.addListener(listener);
    this.onMessageListeners.add(listener);

    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      this.onMessageListeners.delete(listener);
    };
  };

  emit: RpcTransport["emit"] = async (moduleName, event, args) => {
    if (this.shouldShortCircuitRuntimeChannel()) {
      return;
    }

    const message: RpcEvent = {
      type: "RPC_EVENT",
      moduleName,
      event,
      args,
    };

    const promises: Promise<unknown>[] = [];

    // Essentially: if being run from BG, broadcast message to all content-scripts + other ext scripts
    if (chrome.tabs) {
      const tabs = await new Promise<chrome.tabs.Tab[]>((resolve) => {
        chrome.tabs.query({}, resolve);
      });
      for (const tab of tabs) {
        if (tab.id) {
          promises.push(
            chrome.tabs.sendMessage(tab.id, message).catch(() => {
              // Ignore errors if content script is not ready
              // TODO: Maybe there's a better way to handle this
            }),
          );
        }
      }
    }

    promises.push(
      chrome.runtime.sendMessage(message).catch(() => {
        // Ignore errors if no listeners
      }),
    );

    await Promise.allSettled(promises);
  };

  private setupListener() {
    this.onConnectListener = createWebExtensionRpcServerListener({
      portNamePrefix: RPC_CALL_PORT_NAME,
      registry: this.registry,
      trace: (phase, data) => this.trace(phase, data),
      onError: this.options.onError,
    });
    chrome.runtime.onConnect.addListener(this.onConnectListener);
  }
}
