import { deserializeRpcError } from "@app/common/features/core/utils/serialize-error";
import { getRpcAbortError } from "./web-extension-rpc";
import type { WebExtensionRpcTraceFn } from "./transports/web-extension-server";
import type { RpcRequest, RpcResponse } from "../types";

export const RPC_CALL_PORT_NAME = "rpc-call:";
export const MISSING_RECEIVER_MESSAGE = "could not establish connection";

export class RpcReceiverUnavailableError extends Error {}

// A remote method can describe a broken connection on a healthy RPC port.
const responseErrors = new WeakSet<Error>();
export function isRpcResponseError(error: unknown): boolean {
  return error instanceof Error && responseErrors.has(error);
}

interface WebExtensionRpcCallAttempt {
  promise: Promise<unknown>;
  /** False when the request provably never left this context. */
  sent: boolean;
  streaming: () => boolean;
  getNext: () => Promise<IteratorResult<unknown>>;
}

/** Sends the request once over a port of its own and reads the response or stream. */
export function startWebExtensionRpcCallAttempt({
  request,
  attempt,
  tabId,
  signal,
  timeoutMs,
  trace,
  onStreamEnd,
  onStreamError,
}: {
  request: RpcRequest;
  attempt: number;
  /** The tab to call. Without it the call goes to the extension runtime. */
  tabId: number | undefined;
  signal: AbortSignal | undefined;
  /** Zero waits without a timeout. */
  timeoutMs: number;
  trace: WebExtensionRpcTraceFn;
  onStreamEnd: () => void;
  onStreamError: (error: Error) => void;
}): WebExtensionRpcCallAttempt {
  const { id, moduleName, methodName } = request;
  trace("attempt:start", {
    id,
    moduleName,
    methodName,
    attempt,
    tabId,
  });

  let port: chrome.runtime.Port;
  try {
    if (tabId !== undefined) {
      port = chrome.tabs.connect(tabId, {
        name: `${RPC_CALL_PORT_NAME}${id}`,
      });
    } else {
      port = chrome.runtime.connect(undefined, {
        name: `${RPC_CALL_PORT_NAME}${id}`,
      });
    }
  } catch (error) {
    trace("attempt:connect-failed", {
      id,
      moduleName,
      methodName,
      attempt,
      tabId,
      detail: error instanceof Error ? error.message : String(error),
    });
    const err = new Error(
      `Failed to connect to RPC target: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      promise: Promise.reject(err),
      sent: false,
      streaming: () => false,
      getNext: () => Promise.reject(err),
    };
  }

  const lastError = chrome.runtime.lastError;
  if (lastError) {
    port.disconnect();
    trace("attempt:connect-lastError", {
      id,
      moduleName,
      methodName,
      attempt,
      tabId,
      detail: lastError.message,
    });
    const err = new Error(
      `Failed to connect to RPC target: ${lastError.message}`,
    );
    return {
      promise: Promise.reject(err),
      sent: false,
      streaming: () => false,
      getNext: () => Promise.reject(err),
    };
  }

  let promiseResolve: (value: unknown) => void;
  let promiseReject: (reason?: unknown) => void;
  const initialPromise = new Promise((resolve, reject) => {
    promiseResolve = resolve;
    promiseReject = reject;
  });

  const queue: unknown[] = [];
  const blockingResolvers: {
    resolve: (value: IteratorResult<unknown>) => void;
    reject: (reason?: unknown) => void;
  }[] = [];
  let hasError = false;
  let error: unknown;
  let isDone = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const clearTimeoutHandler = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  const resetTimeout = () => {
    clearTimeoutHandler();
    if (timeoutMs === 0) return;
    trace("timeout:reset", {
      id,
      moduleName,
      methodName,
      attempt,
      timeoutMs,
    });
    timeoutId = setTimeout(() => {
      trace("timeout:trigger", {
        id,
        moduleName,
        methodName,
        attempt,
        timeoutMs,
      });
      const timeout = new Error(
        `RPC call timeout: ${moduleName}.${methodName} (${timeoutMs}ms)`,
      );
      // Keep the timeout classification local when callers serialize the error.
      Object.defineProperty(timeout, "code", { value: "ETIMEDOUT" });
      handleError(timeout);
    }, timeoutMs);
  };

  const cleanup = () => {
    clearTimeoutHandler();
    signal?.removeEventListener("abort", onAbort);
    port.onMessage.removeListener(processMessage);
    port.onDisconnect.removeListener(onDisconnect);
    if (resolvedFirst) onStreamEnd();
    trace("attempt:cleanup", {
      id,
      moduleName,
      methodName,
      attempt,
    });
    try {
      port.disconnect();
    } catch (e) {
      // Port may already be disconnected
    }
  };

  const handleError = (incomingError: string | Error) => {
    if (hasError || isDone) return;
    hasError = true;
    const err =
      typeof incomingError === "string"
        ? new Error(incomingError)
        : incomingError;
    error = err;
    trace("attempt:error", {
      id,
      moduleName,
      methodName,
      attempt,
      detail: err.message,
    });
    promiseReject(err);
    while (blockingResolvers.length > 0) {
      const { reject } = blockingResolvers.shift()!;
      reject(err);
    }
    cleanup();
    // Once the first chunk resolves the call, subsequent failures cannot
    // reach the request's rejection handler.
    if (resolvedFirst && !signal?.aborted) onStreamError(err);
  };

  const onAbort = () => {
    handleError(getRpcAbortError(signal));
  };

  const onDisconnect = () => {
    const disconnectError = chrome.runtime.lastError;
    if (disconnectError) {
      const errorMessage = disconnectError.message || "";
      trace("attempt:disconnect", {
        id,
        moduleName,
        methodName,
        attempt,
        detail: errorMessage,
      });
      const message = `Port disconnected: ${errorMessage}`;
      handleError(
        errorMessage.toLowerCase().includes(MISSING_RECEIVER_MESSAGE)
          ? new RpcReceiverUnavailableError(message)
          : new Error(message),
      );
    } else {
      trace("attempt:disconnect", {
        id,
        moduleName,
        methodName,
        attempt,
        detail: "unexpected",
      });
      handleError("Port disconnected unexpectedly");
    }
  };
  port.onDisconnect.addListener(onDisconnect);

  let resolvedFirst = false;
  const processMessage = (response: RpcResponse) => {
    if (hasError || isDone) return;

    trace("attempt:message", {
      id,
      moduleName,
      methodName,
      attempt,
      detail: {
        hasError: !!response.error,
        stream: !!response.stream,
        done: !!response.done,
      },
    });

    if (response.error) {
      const remote = deserializeRpcError(response.error);
      responseErrors.add(remote);
      handleError(remote);
      return;
    }

    clearTimeoutHandler();

    if (!response.stream) {
      isDone = true;
      trace("attempt:resolve", {
        id,
        moduleName,
        methodName,
        attempt,
        detail: "non-stream",
      });
      promiseResolve(response.result);
      cleanup();
      return;
    }

    if (response.done) {
      isDone = true;
      if (!resolvedFirst) {
        resolvedFirst = true;
        trace("attempt:resolve", {
          id,
          moduleName,
          methodName,
          attempt,
          detail: "stream-done-first",
        });
        promiseResolve(undefined);
      }
      cleanup();
    } else {
      queue.push(response.result);
      if (!resolvedFirst) {
        resolvedFirst = true;
        trace("attempt:resolve", {
          id,
          moduleName,
          methodName,
          attempt,
          detail: "stream-first-chunk",
        });
        promiseResolve(response.result);
      }
      resetTimeout();
    }

    while (queue.length > 0 && blockingResolvers.length > 0) {
      const { resolve } = blockingResolvers.shift()!;
      const value = queue.shift();
      resolve({ value, done: false });
    }
    if (isDone && blockingResolvers.length > 0) {
      while (blockingResolvers.length > 0) {
        const { resolve } = blockingResolvers.shift()!;
        resolve({ value: undefined, done: true });
      }
    }
  };

  port.onMessage.addListener(processMessage);
  trace("attempt:listener-attached", {
    id,
    moduleName,
    methodName,
    attempt,
  });

  resetTimeout();

  if (signal) {
    if (signal.aborted) {
      onAbort();
      return {
        promise: initialPromise,
        sent: false,
        streaming: () => false,
        getNext: () => Promise.reject(error),
      };
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  let sent = false;
  try {
    port.postMessage(request);
    sent = true;
    trace("attempt:postMessage-sent", {
      id,
      moduleName,
      methodName,
      attempt,
      tabId,
    });
    const postMessageError = chrome.runtime.lastError;
    if (postMessageError) {
      trace("attempt:postMessage-lastError", {
        id,
        moduleName,
        methodName,
        attempt,
        detail: postMessageError.message,
      });
      handleError(
        `Failed to send message to background worker: ${postMessageError.message}`,
      );
    }
  } catch (error) {
    trace("attempt:postMessage-failed", {
      id,
      moduleName,
      methodName,
      attempt,
      detail: error instanceof Error ? error.message : String(error),
    });
    handleError(
      `Failed to send message to background worker: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return {
    promise: initialPromise,
    sent,
    streaming: () => resolvedFirst && !isDone && !hasError,
    getNext: () => {
      if (hasError) return Promise.reject(error);
      if (queue.length > 0)
        return Promise.resolve({
          value: queue.shift(),
          done: false,
        });
      if (isDone) return Promise.resolve({ value: undefined, done: true });

      return new Promise<IteratorResult<unknown>>((resolve, reject) => {
        blockingResolvers.push({ resolve, reject });
      });
    },
  };
}
