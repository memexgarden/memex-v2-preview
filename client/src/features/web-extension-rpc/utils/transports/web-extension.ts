import { Effect, Result } from "effect";
import type {
  RpcCallOptions,
  RpcTransport,
  RpcRequest,
  RpcEvent,
  RpcRuntimeEvents,
  RegisteredModule,
} from "../../types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  getRpcAbortError,
  containsRpcSignal,
  rejectedRemoteCall,
  isAbortSignal,
} from "../web-extension-rpc";
import {
  isRpcResponseError,
  MISSING_RECEIVER_MESSAGE,
  RPC_CALL_PORT_NAME,
  RpcReceiverUnavailableError,
  startWebExtensionRpcCallAttempt,
} from "../web-extension-rpc-call-attempt";
import { createWebExtensionRpcServerListener } from "./web-extension-server";

const DEFAULT_TIMEOUT_MS = 30000;
const INVALIDATED_CONTEXT_MESSAGE = "extension context invalidated";
const FATAL_RUNTIME_CHANNEL_ERROR_PATTERNS = [
  INVALIDATED_CONTEXT_MESSAGE,
  "receiving end does not exist",
  MISSING_RECEIVER_MESSAGE,
  "message port closed",
  "disconnected port",
];

function getRpcTransportErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isFatalRpcRuntimeChannelError(error: unknown): boolean {
  if (isRpcResponseError(error)) return false;
  const message = getRpcTransportErrorMessage(error).toLowerCase();
  return FATAL_RUNTIME_CHANNEL_ERROR_PATTERNS.some((pattern) =>
    message.includes(pattern),
  );
}

export interface WebExtensionRpcTransportOptions {
  defaultTimeoutMs?: number;
  enableFatalRuntimeChannelCircuitBreaker?: boolean;
  /** The service worker holds these events from its first turn on. */
  runtimeEvents?: RpcRuntimeEvents;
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

  private readonly activeCalls = new Set<() => void>();
  private readonly activeServers = new Set<() => void>();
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

  private get runtimeEvents() {
    return this.options.runtimeEvents ?? chrome.runtime;
  }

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
    for (const abort of this.activeCalls) abort();
    for (const close of this.activeServers) close();
    if (this.onConnectListener) {
      this.runtimeEvents.onConnect.removeListener(this.onConnectListener);
      this.onConnectListener = undefined;
    }
    for (const listener of this.onMessageListeners) {
      this.runtimeEvents.onMessage.removeListener(listener);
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

  call: RpcTransport["call"] = (moduleName, methodName, args, options) => {
    const caller = isAbortSignal(options?.signal) ? options.signal : undefined;
    if (caller?.aborted) return rejectedRemoteCall(getRpcAbortError(caller));
    if (this.shouldShortCircuitRuntimeChannel(options)) {
      return rejectedRemoteCall(this.fatalRuntimeChannelError!);
    }
    if (containsRpcSignal(args))
      return rejectedRemoteCall(
        new TypeError("Pass AbortSignal in RPC call options"),
      );

    const id = generateUUID();
    const request: RpcRequest = {
      type: "RPC_REQUEST",
      id,
      moduleName,
      methodName,
      // Chrome sends JSON, which turns undefined into null. Without the last
      // undefined arguments, the method uses its own defaults.
      args: args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1),
    };
    const maxRetries = options?.extraRetries ?? 3;
    const retryDelayMs = 1000;
    const controller = new AbortController();
    const { signal } = controller;
    const abort = () => controller.abort(caller?.reason);
    let closed = false;
    const close = () => {
      closed = true;
      controller.abort();
    };
    const finish = () => {
      if (!this.activeCalls.delete(abort)) return;
      caller?.removeEventListener("abort", abort);
    };
    this.activeCalls.add(abort);
    caller?.addEventListener("abort", abort, { once: true });

    let current: ReturnType<typeof startWebExtensionRpcCallAttempt> | undefined;
    const report = (error: unknown) => {
      this.maybeOpenRuntimeChannelCircuit(error, options);
      this.options.onError?.(error, { moduleName, methodName });
    };
    const requestEffect = Effect.gen({ self: this }, function* () {
      for (let attempt = 0; ; attempt++) {
        const outcome = yield* Effect.result(
          Effect.tryPromise({
            try: () => {
              current = startWebExtensionRpcCallAttempt({
                request,
                attempt,
                tabId: options?.tabId,
                signal,
                timeoutMs:
                  options?.timeoutMs ??
                  this.options.defaultTimeoutMs ??
                  DEFAULT_TIMEOUT_MS,
                trace: (phase, data) => this.trace(phase, data),
                onStreamEnd: finish,
                onStreamError: report,
              });
              return current.promise;
            },
            catch: (error) => error,
          }),
        );
        if (Result.isSuccess(outcome)) return outcome.success;
        const err = outcome.failure;
        if (signal.aborted) return yield* Effect.fail(getRpcAbortError(signal));
        const message = getRpcTransportErrorMessage(err);
        this.trace("attempt:failed", {
          id,
          moduleName,
          methodName,
          attempt,
          detail: message,
        });
        const transient =
          message.includes("disconnected port") ||
          message.toLowerCase().includes(MISSING_RECEIVER_MESSAGE) ||
          message.includes("message port closed");
        // Only a connection failure proves non-delivery after postMessage returns.
        const undelivered =
          !current?.sent || err instanceof RpcReceiverUnavailableError;
        const repeatable =
          options?.repeatable === true &&
          !isRpcResponseError(err) &&
          !message.toLowerCase().includes(INVALIDATED_CONTEXT_MESSAGE);
        if (
          (!repeatable && (!undelivered || !transient)) ||
          attempt >= maxRetries
        ) {
          report(err);
          return yield* Effect.fail(err);
        }
        this.trace("attempt:retrying", {
          id,
          moduleName,
          methodName,
          attempt,
          detail: { retryDelayMs, maxRetries },
        });
        yield* Effect.sleep(retryDelayMs);
      }
    });

    const first = Effect.runPromise(requestEffect, { signal })
      .catch((error) => {
        if (closed) return undefined;
        throw signal.aborted ? getRpcAbortError(signal) : error;
      })
      .finally(() => {
        if (!current?.streaming()) finish();
      });

    // The first response selects the successful attempt. Never retry a stream
    // after handing its first chunk to the caller.
    const done = { done: true, value: undefined } as const;
    const iterator: AsyncIterableIterator<unknown> = {
      [Symbol.asyncIterator]() {
        void first.catch(() => undefined);
        return this;
      },
      next: () =>
        Effect.runPromise(
          Effect.gen(function* () {
            yield* Effect.tryPromise({
              try: () => first,
              catch: (error) => error,
            });
            if (closed || !current) return done;
            return yield* Effect.tryPromise({
              try: current.getNext,
              catch: (error) => error,
            });
          }),
        ).catch((error) => {
          if (closed) return done;
          throw error;
        }),
      return: () => {
        close();
        return Promise.resolve(done);
      },
    };
    return Object.assign(first, iterator);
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

    this.runtimeEvents.onMessage.addListener(listener);
    this.onMessageListeners.add(listener);

    return () => {
      this.runtimeEvents.onMessage.removeListener(listener);
      this.onMessageListeners.delete(listener);
    };
  };

  emit: RpcTransport["emit"] = (moduleName, event, args) => {
    if (this.shouldShortCircuitRuntimeChannel()) return Promise.resolve();

    const message: RpcEvent = {
      type: "RPC_EVENT",
      moduleName,
      event,
      args,
    };
    // A context that is not ready, or has no listener, misses the event.
    const send = (work: () => Promise<unknown>) =>
      Effect.ignore(Effect.tryPromise({ try: work, catch: (error) => error }));

    return Effect.runPromise(
      Effect.gen(function* () {
        // The background also reaches the content scripts.
        const tabs = chrome.tabs
          ? yield* Effect.callback<chrome.tabs.Tab[] | undefined>((resume) => {
              chrome.tabs.query({}, (found) => resume(Effect.succeed(found)));
            })
          : [];
        const tabIds = (tabs ?? []).flatMap((tab) => tab.id || []);
        yield* Effect.all(
          [
            ...tabIds.map((tabId) =>
              send(() => chrome.tabs.sendMessage(tabId, message)),
            ),
            send(() => chrome.runtime.sendMessage(message)),
          ],
          { concurrency: "unbounded", discard: true },
        );
      }),
    );
  };

  private setupListener() {
    this.onConnectListener = createWebExtensionRpcServerListener({
      portNamePrefix: RPC_CALL_PORT_NAME,
      activeServers: this.activeServers,
      registry: this.registry,
      trace: (phase, data) => this.trace(phase, data),
      onError: this.options.onError,
    });
    this.runtimeEvents.onConnect.addListener(this.onConnectListener);
  }
}
