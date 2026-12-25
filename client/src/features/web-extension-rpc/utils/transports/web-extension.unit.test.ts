import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportableFailure } from "@app/common/features/error-handling/utils/failure-report";
import {
  AccountChangedError,
  isAccountChangedError,
} from "@/features/core/utils/require-current-account";
import { getRpcAbortError, isAbortError } from "../web-extension-rpc";
import type { RpcRequest, RpcResponse } from "../../types";
import {
  installFakeChromeRuntime,
  type FakeConnection,
} from "../test-fixtures/chrome-ports";
import {
  WebExtensionRpcTransport,
  type WebExtensionRpcTransportOptions,
} from "./web-extension";

const RETRY_DELAY_MS = 1000;
const MISSING_RECEIVER =
  "Could not establish connection. Receiving end does not exist.";

function respond(
  connection: FakeConnection,
  response: Omit<RpcResponse, "type" | "id">,
) {
  const request = connection.requests[0] as RpcRequest;
  connection.sendFromServer({
    type: "RPC_RESPONSE",
    id: request.id,
    ...response,
  });
}

function setup(
  options: WebExtensionRpcTransportOptions = {},
  chromeParams?: Parameters<typeof installFakeChromeRuntime>[0],
) {
  const chrome = installFakeChromeRuntime(chromeParams);
  const onError = vi.fn();
  const transport = new WebExtensionRpcTransport({ onError, ...options });
  return { ...chrome, onError, transport };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

/** Settles a promise into a value that a later assertion can read. */
function outcomeOf(promise: Promise<unknown>) {
  const outcome: { value?: unknown; error?: unknown; settled: boolean } = {
    settled: false,
  };
  void promise.then(
    (value) => Object.assign(outcome, { value, settled: true }),
    (error: unknown) => Object.assign(outcome, { error, settled: true }),
  );
  return outcome;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("WebExtensionRpcTransport.call", () => {
  it("leaves out the last undefined arguments, which Chrome sends as null", () => {
    const { transport, connections } = setup();
    void transport.call("ai", "select", ["chat", undefined]);
    void transport.call("ai", "select", [undefined, "chat", undefined]);

    expect(connections[0].requests).toMatchObject([{ args: ["chat"] }]);
    expect(connections[1].requests).toMatchObject([
      { args: [undefined, "chat"] },
    ]);
  });

  it("sends one request and closes the port after the result", async () => {
    const { transport, connections } = setup();
    const call = transport.call("notes", "load", ["a", 1]);

    expect(connections).toHaveLength(1);
    expect(connections[0].targetTabId).toBeUndefined();
    expect(connections[0].requests).toEqual([
      {
        type: "RPC_REQUEST",
        id: connections[0].client.name.replace("rpc-call:", ""),
        moduleName: "notes",
        methodName: "load",
        args: ["a", 1],
      },
    ]);
    respond(connections[0], { result: { ok: true } });

    await expect(call).resolves.toEqual({ ok: true });
    expect(connections[0].isClosed()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("connects to the tab that the options name", async () => {
    const { transport, connections } = setup();
    const call = transport.call("notes", "load", [], { tabId: 7 });
    expect(connections[0].targetTabId).toBe(7);
    respond(connections[0], { result: null });
    await expect(call).resolves.toBeNull();
  });

  it("rebuilds the error of the other side with its code", async () => {
    const { transport, connections, onError } = setup();
    const outcome = outcomeOf(transport.call("notes", "load", []));
    respond(connections[0], {
      error: { message: "No access", errorCode: "forbidden" },
    });
    await flush();

    expect(outcome.error).toMatchObject({
      message: "No access",
      errorCode: "forbidden",
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(outcome.error, {
      moduleName: "notes",
      methodName: "load",
    });
    expect(connections).toHaveLength(1);
    expect(connections[0].isClosed()).toBe(true);
  });

  it("rejects at the timeout of the call, not at the default", async () => {
    const { transport, connections } = setup({ defaultTimeoutMs: 100 });
    const outcome = outcomeOf(
      transport.call("notes", "load", [], { timeoutMs: 250 }),
    );
    await vi.advanceTimersByTimeAsync(249);
    expect(outcome.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(outcome.error).toEqual(
      new Error("RPC call timeout: notes.load (250ms)"),
    );
    expect(connections).toHaveLength(1);
    expect(connections[0].isClosed()).toBe(true);
  });

  it("uses the default timeout of 30 seconds and no timeout for zero", async () => {
    const { transport } = setup();
    const defaulted = outcomeOf(transport.call("notes", "load", []));
    const unlimited = outcomeOf(
      transport.call("notes", "load", [], { timeoutMs: 0 }),
    );
    await vi.advanceTimersByTimeAsync(29_999);
    expect(defaulted.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(defaulted.error).toEqual(
      new Error("RPC call timeout: notes.load (30000ms)"),
    );
    expect(unlimited.settled).toBe(false);
  });
});

describe("WebExtensionRpcTransport streams", () => {
  it("gives chunks to waiting and later readers, then ends", async () => {
    const { transport, connections } = setup();
    const call = transport.call("chat", "stream", []);
    const iterator = call[Symbol.asyncIterator]();
    const waiting = iterator.next();
    const alsoWaiting = iterator.next();
    await flush();

    respond(connections[0], { result: "a", stream: true, done: false });
    respond(connections[0], { result: "b", stream: true, done: false });
    respond(connections[0], { result: "c", stream: true, done: false });
    await expect(waiting).resolves.toEqual({ value: "a", done: false });
    await expect(alsoWaiting).resolves.toEqual({ value: "b", done: false });
    await expect(call).resolves.toBe("a");
    await expect(iterator.next()).resolves.toEqual({ value: "c", done: false });

    const last = iterator.next();
    await flush();
    respond(connections[0], { stream: true, done: true });
    await expect(last).resolves.toEqual({ value: undefined, done: true });
    await expect(iterator.next()).resolves.toEqual({
      value: undefined,
      done: true,
    });
    expect(connections[0].isClosed()).toBe(true);
  });

  it("resolves an empty stream to undefined", async () => {
    const { transport, connections } = setup();
    const call = transport.call("chat", "stream", []);
    respond(connections[0], { stream: true, done: true });
    await expect(call).resolves.toBeUndefined();
  });

  it("starts the timeout again with each chunk and rejects waiting readers", async () => {
    const { transport, connections } = setup({ defaultTimeoutMs: 100 });
    const call = transport.call("chat", "stream", []);
    const iterator = call[Symbol.asyncIterator]();
    await vi.advanceTimersByTimeAsync(80);
    respond(connections[0], { result: "a", stream: true, done: false });
    await flush();
    await expect(iterator.next()).resolves.toEqual({ value: "a", done: false });

    const waiting = outcomeOf(iterator.next());
    await vi.advanceTimersByTimeAsync(99);
    expect(waiting.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(waiting.error).toEqual(
      new Error("RPC call timeout: chat.stream (100ms)"),
    );
  });

  it("closes the port when the reader stops early", async () => {
    const { transport, connections } = setup();
    const call = transport.call("chat", "stream", []);
    const iterator = call[Symbol.asyncIterator]();
    respond(connections[0], { result: "a", stream: true, done: false });
    await flush();
    await iterator.return?.();
    expect(connections[0].isClosed()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("WebExtensionRpcTransport delivery failures", () => {
  it("tries again after one second when nobody received the request", async () => {
    const { transport, connections, onError } = setup();
    const outcome = outcomeOf(transport.call("notes", "load", []));
    connections[0].closeFromServer(MISSING_RECEIVER);
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS - 1);
    expect(connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connections).toHaveLength(2);
    expect(connections[1].requests).toEqual(connections[0].requests);

    respond(connections[1], { result: "late" });
    await flush();
    expect(outcome.value).toBe("late");
    expect(onError).not.toHaveBeenCalled();
  });

  it("does not send a request twice when the channel closed after delivery", async () => {
    const { transport, connections } = setup();
    const outcome = outcomeOf(transport.call("notes", "save", []));
    connections[0].closeFromServer("The message port closed.");
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS * 5);
    expect(connections).toHaveLength(1);
    expect(outcome.error).toEqual(
      new Error("Port disconnected: The message port closed."),
    );
  });

  it("reports a close without a reason", async () => {
    const { transport, connections } = setup();
    const outcome = outcomeOf(transport.call("notes", "save", []));
    connections[0].closeFromServer();
    await flush();
    expect(outcome.error).toEqual(new Error("Port disconnected unexpectedly"));
  });

  it("tries again when the port refuses the request", async () => {
    const { transport, connections } = setup(
      {},
      {
        onBeforeClientPost: (attempt) => {
          if (attempt === 0) {
            throw new Error("Attempting to use a disconnected port object");
          }
        },
      },
    );
    const call = transport.call("notes", "save", []);
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    expect(connections).toHaveLength(2);
    respond(connections[1], { result: 1 });
    await expect(call).resolves.toBe(1);
  });

  it("stops after the allowed retries and opens the circuit", async () => {
    const { transport, connections, onError } = setup(
      { enableFatalRuntimeChannelCircuitBreaker: true },
      {
        onBeforeConnect: () => {
          throw new Error(MISSING_RECEIVER);
        },
      },
    );
    const outcome = outcomeOf(
      transport.call("notes", "load", [], { extraRetries: 1 }),
    );
    await flush();
    expect(outcome.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);

    const error = new Error(
      `Failed to connect to RPC target: ${MISSING_RECEIVER}`,
    );
    expect(outcome.error).toEqual(error);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(transport.isFatalRuntimeChannelCircuitOpen()).toBe(true);
    await expect(transport.call("notes", "load", [])).rejects.toEqual(error);
    expect(connections).toHaveLength(0);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("reports a runtime error that the send left behind", async () => {
    const chrome = setup(
      {},
      {
        onBeforeClientPost: () => {
          chrome.runtime.lastError = { message: "Message too large" };
        },
      },
    );
    const outcome = outcomeOf(chrome.transport.call("notes", "save", []));
    chrome.runtime.lastError = undefined;
    await flush();
    expect(outcome.error).toEqual(
      new Error(
        "Failed to send message to background worker: Message too large",
      ),
    );
    expect(chrome.connections).toHaveLength(1);
  });
});

describe("WebExtensionRpcTransport cancellation", () => {
  function trackedSignal() {
    const controller = new AbortController();
    const active = new Set<unknown>();
    const { signal } = controller;
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    signal.addEventListener = (
      type: string,
      handler: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      active.add(handler);
      add(type, handler, options);
    };
    signal.removeEventListener = (
      type: string,
      handler: EventListenerOrEventListenerObject,
    ) => {
      active.delete(handler);
      remove(type, handler);
    };
    return { controller, signal, active };
  }

  it("rejects with the abort reason and closes the port", async () => {
    const { transport, connections, onError } = setup();
    const { controller, signal } = trackedSignal();
    const outcome = outcomeOf(transport.call("notes", "load", [], { signal }));
    const reason = new Error("Page closed");
    controller.abort(reason);
    await flush();
    expect(outcome.error).toBe(reason);
    expect(connections[0].isClosed()).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it("gives the abort reason to a reader that waits for a chunk", async () => {
    const { transport, connections } = setup();
    const { controller, signal } = trackedSignal();
    const call = transport.call("chat", "stream", [], { signal });
    const iterator = call[Symbol.asyncIterator]();
    respond(connections[0], { result: "a", stream: true, done: false });
    await flush();
    await expect(iterator.next()).resolves.toEqual({ value: "a", done: false });

    const waiting = outcomeOf(iterator.next());
    await flush();
    const reason = new Error("Page closed");
    controller.abort(reason);
    await flush();
    expect(waiting.error).toBe(reason);
    expect(connections[0].isClosed()).toBe(true);
  });

  it("removes its abort listener after the result", async () => {
    const { transport, connections } = setup();
    const { signal, active } = trackedSignal();
    const call = transport.call("notes", "load", [], { signal });
    expect(active.size).toBe(1);
    respond(connections[0], { result: 1 });
    await call;
    expect(active.size).toBe(0);
  });

  it("stops the wait for a retry", async () => {
    const { transport, connections } = setup();
    const { controller, signal } = trackedSignal();
    const outcome = outcomeOf(transport.call("notes", "load", [], { signal }));
    connections[0].closeFromServer(MISSING_RECEIVER);
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS / 2);
    controller.abort();
    await flush();
    expect(outcome.error).toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS * 5);
    expect(connections).toHaveLength(1);
  });
});

describe("WebExtensionRpcTransport server", () => {
  it.each([
    getRpcAbortError(),
    new DOMException("The operation timed out.", "TimeoutError"),
    new AccountChangedError(),
  ])(
    "preserves the caller's error checks across a port ($name)",
    async (original) => {
      const { transport, connections, onError } = setup();
      const server = new WebExtensionRpcTransport({});
      server.register("auth", {
        getCurrentUser() {
          throw original;
        },
      });
      const result = outcomeOf(transport.call("auth", "getCurrentUser", []));
      await flush();
      expect(result.error).toBeInstanceOf(Error);
      expect(result.error).not.toBe(original);
      expect(result.error).toMatchObject({ message: original.message });
      expect(isAbortError(result.error)).toBe(isAbortError(original));
      expect(isAccountChangedError(result.error)).toBe(
        isAccountChangedError(original),
      );
      expect(reportableFailure(result.error)?.kind).toBe(
        reportableFailure(original)?.kind,
      );
      expect(onError).toHaveBeenCalledExactlyOnceWith(result.error, {
        moduleName: "auth",
        methodName: "getCurrentUser",
      });
      expect(connections[0].isClosed()).toBe(true);
      server.destroy();
      transport.destroy();
    },
  );

  it("gives the method the calling tab and a signal that ends with the port", async () => {
    const { transport, connections } = setup({}, { callingTabId: 42 });
    const contexts: { callingTabId?: number; signal: AbortSignal }[] = [];
    const module = {
      whoCalls(this: { rpcContext: (typeof contexts)[number] }) {
        contexts.push(this.rpcContext);
        return new Promise(() => undefined);
      },
    };
    transport.register("tabs", module as never);

    const controller = new AbortController();
    const outcome = outcomeOf(
      transport.call("tabs", "whoCalls", [], { signal: controller.signal }),
    );
    await flush();
    expect(connections).toHaveLength(1);
    expect(contexts).toHaveLength(1);
    expect(contexts[0].callingTabId).toBe(42);
    expect(contexts[0].signal.aborted).toBe(false);
    expect(module).not.toHaveProperty("rpcContext");

    controller.abort();
    await flush();
    expect(contexts[0].signal.aborted).toBe(true);
    expect(outcome.error).toMatchObject({ name: "AbortError" });
  });
});

describe("WebExtensionRpcTransport.emit", () => {
  const event = {
    type: "RPC_EVENT",
    moduleName: "auth",
    event: "authStateChanged",
    args: [1],
  };

  function setupTabs(tabs: { id?: number }[] | undefined) {
    const { transport } = setup();
    const sendToTab = vi.fn(async (_tabId: number, _message: unknown) => {});
    const sendToPages = vi.fn(async (_message: unknown) => {});
    Object.assign(chrome.tabs, {
      query: (_filter: object, found: (value: typeof tabs) => void) =>
        found(tabs),
      sendMessage: sendToTab,
    });
    Object.assign(chrome.runtime, { sendMessage: sendToPages });
    return { transport, sendToTab, sendToPages };
  }

  it("sends the event to each tab and to the extension pages", async () => {
    const t = setupTabs([{ id: 7 }, {}, { id: 8 }]);
    t.sendToTab.mockRejectedValueOnce(new Error(MISSING_RECEIVER));
    t.sendToPages.mockRejectedValueOnce(new Error(MISSING_RECEIVER));
    await t.transport.emit("auth", "authStateChanged", [1]);
    expect(t.sendToTab.mock.calls).toEqual([
      [7, event],
      [8, event],
    ]);
    expect(t.sendToPages.mock.calls).toEqual([[event]]);
  });

  it("reaches the extension pages when the browser gives no tabs", async () => {
    const t = setupTabs(undefined);
    await t.transport.emit("auth", "authStateChanged", [1]);
    expect(t.sendToPages.mock.calls).toEqual([[event]]);
  });
});
