import {
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
} from "@/features/mobile-browser/ui/mobile-browser-messages";
import { MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD } from "@app/common/features/mobile-browser/utils/page-bridge-protocol";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type {
  RpcContext,
  RemoteCall,
} from "@/features/web-extension-rpc/types";
import { MobileNativeRpcTransport } from "./mobile-native-rpc-transport";

type TrackedTarget = EventTarget & {
  listenerCount(type: string): number;
};

function createTrackedEventTarget(): TrackedTarget {
  const target = new EventTarget();
  const counts = new Map<string, number>();
  const origAdd = target.addEventListener.bind(target);
  const origRemove = target.removeEventListener.bind(target);
  target.addEventListener = (type, listener, options) => {
    counts.set(type, (counts.get(type) ?? 0) + 1);
    origAdd(type, listener, options);
  };
  target.removeEventListener = (type, listener, options) => {
    counts.set(type, Math.max(0, (counts.get(type) ?? 0) - 1));
    origRemove(type, listener, options);
  };
  return Object.assign(target, {
    listenerCount: (type: string) => counts.get(type) ?? 0,
  });
}

function createTrackedWindow() {
  const target = createTrackedEventTarget();
  const posted: Record<string, unknown>[] = [];
  const win = Object.assign(target, {
    ReactNativeWebView: {
      postMessage(raw: string) {
        posted.push(JSON.parse(raw) as Record<string, unknown>);
      },
    },
  });
  return {
    window: win,
    posted,
    listenerCount: () =>
      target.listenerCount(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT),
    deliver(detail: unknown) {
      target.dispatchEvent(
        new CustomEvent(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT, { detail }),
      );
    },
  };
}

function trackAbortSignal(controller: AbortController) {
  let count = 0;
  const target: EventTarget = controller.signal;
  const origAdd = target.addEventListener.bind(target);
  const origRemove = target.removeEventListener.bind(target);
  target.addEventListener = (type, listener, options) => {
    if (type === "abort") {
      count += 1;
      if (
        typeof options === "object" &&
        options != null &&
        "signal" in options &&
        options.signal
      ) {
        const cleanupSignal = options.signal;
        cleanupSignal.addEventListener(
          "abort",
          () => {
            count = Math.max(0, count - 1);
          },
          { once: true },
        );
      }
    }
    origAdd(type, listener, options);
  };
  target.removeEventListener = (type, listener, options) => {
    if (type === "abort") {
      count = Math.max(0, count - 1);
    }
    origRemove(type, listener, options);
  };
  return () => count;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

describe("MobileNativeRpcTransport cancellation", () => {
  it("rejects pre-aborted reads and non-serializable AbortSignal arguments without posting", async () => {
    const fake = createTrackedWindow();
    const transport = new MobileNativeRpcTransport(fake.window);

    const aborted = new AbortController();
    aborted.abort(new DOMException("already gone", "AbortError"));
    await expect(
      transport.call("reader", "load", [], { signal: aborted.signal }),
    ).rejects.toThrow("already gone");

    const live = new AbortController();
    await expect(
      transport.call("reader", "load", [{ signal: live.signal }]),
    ).rejects.toThrow("Pass AbortSignal in RPC call options");

    expect(fake.posted).toEqual([]);
    transport.destroy();
    expect(fake.listenerCount()).toBe(0);
  });

  it("cancels an in-flight read via options.signal, notifies remote server, and leaves zero retained listeners", async () => {
    const callerWin = createTrackedWindow();
    const serverWin = createTrackedWindow();
    const activeDocKey = "doc-1";

    const callerTransport = new MobileNativeRpcTransport(callerWin.window, {
      documentBinding: { getDocumentKey: () => activeDocKey },
    });
    const serverTransport = new MobileNativeRpcTransport(serverWin.window, {
      documentBinding: { getDocumentKey: () => activeDocKey },
    });

    const origCallerPost = callerWin.window.ReactNativeWebView!.postMessage;
    callerWin.window.ReactNativeWebView!.postMessage = (raw) => {
      origCallerPost(raw);
      serverWin.deliver(JSON.parse(raw));
    };
    const origServerPost = serverWin.window.ReactNativeWebView!.postMessage;
    serverWin.window.ReactNativeWebView!.postMessage = (raw) => {
      origServerPost(raw);
      callerWin.deliver(JSON.parse(raw));
    };

    const serverReadAborted = createDeferred<boolean>();
    const serverPending = createDeferred<string>();
    serverTransport.register("reader", {
      fetchPage(this: { rpcContext?: RpcContext }) {
        this.rpcContext?.signal.addEventListener(
          "abort",
          () => serverReadAborted.resolve(true),
          { once: true },
        );
        return serverPending.promise as RemoteCall<unknown>;
      },
    });

    const client = createRpcClient<{
      reader: { fetchPage(): Promise<string> };
    }>(callerTransport);

    const readController = new AbortController();
    const getReadListeners = trackAbortSignal(readController);
    const call = client({ signal: readController.signal }).reader.fetchPage();

    await flushMicrotasks();
    expect(callerWin.posted).toHaveLength(1);
    expect(callerWin.posted[0]?.type).toBe(
      MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    );

    readController.abort();
    await expect(call).rejects.toMatchObject({ name: "AbortError" });
    await expect(serverReadAborted.promise).resolves.toBe(true);
    expect(callerWin.posted[1]).toMatchObject({
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: "doc-1",
    });

    serverPending.resolve("late-value");
    await flushMicrotasks();
    expect(serverWin.posted).toEqual([]);
    expect(getReadListeners()).toBe(0);
    expect(callerTransport["pendingCalls"].size).toBe(0);
    expect(serverTransport["activeRequests"].size).toBe(0);

    callerTransport.destroy();
    serverTransport.destroy();
    expect(callerWin.listenerCount()).toBe(0);
    expect(serverWin.listenerCount()).toBe(0);
  });

  it("combines defaultContext.signal and options.signal without AbortSignal.any (iOS 16.4) and releases both listeners", async () => {
    const origAny = Object.getOwnPropertyDescriptor(AbortSignal, "any");
    Object.defineProperty(AbortSignal, "any", {
      value: undefined,
      configurable: true,
    });
    try {
      const fake = createTrackedWindow();
      const defaultController = new AbortController();
      const callController = new AbortController();
      const getDefaultListeners = trackAbortSignal(defaultController);
      const getCallListeners = trackAbortSignal(callController);

      const transport = new MobileNativeRpcTransport(fake.window, {
        defaultContext: { signal: defaultController.signal },
      });

      const call = transport.call("reader", "load", [], {
        signal: callController.signal,
      });
      const requestId = (fake.posted[0]?.request as { id: string } | undefined)
        ?.id;
      expect(requestId).toBeTruthy();

      fake.deliver({
        type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
        response: { type: "RPC_RESPONSE", id: requestId, result: "ok" },
      });
      await expect(call).resolves.toBe("ok");
      expect(getDefaultListeners()).toBe(0);
      expect(getCallListeners()).toBe(0);

      const secondCall = transport.call("reader", "load", [], {
        signal: callController.signal,
      });
      defaultController.abort(new DOMException("bridge closed", "AbortError"));
      await expect(secondCall).rejects.toThrow("bridge closed");
      expect(getDefaultListeners()).toBe(0);
      expect(getCallListeners()).toBe(0);

      transport.destroy();
    } finally {
      if (origAny) Object.defineProperty(AbortSignal, "any", origAny);
      else Reflect.deleteProperty(AbortSignal, "any");
    }
  });

  it("cancels only obsolete reads on navigation while Rule W writes finish and late responses cannot reach replacement page", async () => {
    const fake = createTrackedWindow();
    let currentDoc = "doc-1";
    const transport = new MobileNativeRpcTransport(fake.window, {
      documentBinding: { getDocumentKey: () => currentDoc },
    });

    const readAborted = createDeferred<boolean>();
    const writeGate = createDeferred<string>();
    let writeCommitted = false;

    transport.register("page", {
      readData(this: { rpcContext?: RpcContext }) {
        this.rpcContext?.signal.addEventListener(
          "abort",
          () => readAborted.resolve(true),
          { once: true },
        );
        return new Promise(() => undefined) as RemoteCall<unknown>;
      },
      saveNote() {
        return writeGate.promise.then((value) => {
          writeCommitted = true;
          return value;
        }) as RemoteCall<unknown>;
      },
    });

    const readController = new AbortController();
    const outboundRead = transport.call("helper", "read", [], {
      signal: readController.signal,
    });
    const outboundWrite = transport.call("helper", "save", [{ text: "note" }]);
    const writeReqId = (fake.posted[1].request as { id: string }).id;

    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
      request: {
        type: "RPC_REQUEST",
        id: "in-read-1",
        moduleName: "page",
        methodName: "readData",
        args: [],
      },
      [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: "doc-1",
    });
    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
      request: {
        type: "RPC_REQUEST",
        id: "in-write-1",
        moduleName: "page",
        methodName: "saveNote",
        args: [],
      },
      [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: "doc-1",
    });
    await flushMicrotasks();

    readController.abort();
    await expect(outboundRead).rejects.toMatchObject({ name: "AbortError" });
    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: writeReqId, result: "saved" },
      [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: "doc-1",
    });
    await expect(outboundWrite).resolves.toBe("saved");

    const postedBeforeNav = fake.posted.length;
    currentDoc = "doc-2";
    transport.rejectPendingCalls(new Error("The page changed"));
    await expect(readAborted.promise).resolves.toBe(true);

    writeGate.resolve("committed-after-nav");
    await flushMicrotasks();
    expect(writeCommitted).toBe(true);
    expect(fake.posted.length).toBe(postedBeforeNav);

    const doc2Call = transport.call("helper", "read", []);
    const doc2ReqId = (fake.posted.at(-1)!.request as { id: string }).id;
    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: doc2ReqId, result: "stale-doc-1" },
      [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: "doc-1",
    });
    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: doc2ReqId, result: "fresh-doc-2" },
      [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: "doc-2",
    });
    await expect(doc2Call).resolves.toBe("fresh-doc-2");

    transport.destroy();
    expect(fake.listenerCount()).toBe(0);
  });

  it("keeps replacement subscriptions when an old cleanup runs after reconnect", () => {
    const fake = createTrackedWindow();
    const transport = new MobileNativeRpcTransport(fake.window);
    const old = vi.fn();
    const fresh = vi.fn();
    const unsubscribe = transport.on("page", "changed", old);
    transport.destroy();
    transport.start();
    transport.on("page", "changed", fresh);
    unsubscribe();
    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
      event: {
        type: "RPC_EVENT",
        moduleName: "page",
        event: "changed",
        args: [],
      },
    });
    expect(old).not.toHaveBeenCalled();
    expect(fresh).toHaveBeenCalledOnce();
    transport.destroy();
  });

  it("stops server async generators on stream return() and supports idempotent start/destroy/reconnect", async () => {
    const fake = createTrackedWindow();
    const transport = new MobileNativeRpcTransport(fake.window);

    transport.start();
    expect(fake.listenerCount()).toBe(1);

    fake.deliver({ type: "MEMEX_MOBILE_FUTURE_MESSAGE_TYPE", payload: 1 });

    let generatorCleanedUp = false;
    transport.register("streamMod", {
      items(this: { rpcContext?: RpcContext }) {
        const signal = this.rpcContext?.signal;
        const stream: AsyncIterable<string> = {
          async *[Symbol.asyncIterator]() {
            try {
              yield "first";
              await new Promise<void>((resolve) => {
                signal?.addEventListener("abort", () => resolve(), {
                  once: true,
                });
              });
              yield "second";
            } finally {
              generatorCleanedUp = true;
            }
          },
        };
        return stream as RemoteCall<string>;
      },
    });

    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
      request: {
        type: "RPC_REQUEST",
        id: "stream-1",
        moduleName: "streamMod",
        methodName: "items",
        args: [],
      },
    });
    await flushMicrotasks();
    expect(fake.posted).toContainEqual({
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: {
        type: "RPC_RESPONSE",
        id: "stream-1",
        result: "first",
        stream: true,
        done: false,
      },
    });

    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: "stream-1",
    });
    await flushMicrotasks();
    expect(generatorCleanedUp).toBe(true);

    const streamCall = transport.call("remote", "stream", []);
    const streamReqId = (fake.posted.at(-1)!.request as { id: string }).id;
    const iter = streamCall[Symbol.asyncIterator]();
    await iter.return?.();
    expect(fake.posted.at(-1)).toEqual({
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: streamReqId,
    });

    const outstanding = transport.call("remote", "ping", []);
    const oldId = (fake.posted.at(-1)!.request as { id: string }).id;
    transport.destroy();
    await expect(outstanding).rejects.toThrow(
      "The native RPC transport was destroyed",
    );
    expect(fake.posted.at(-1)).toEqual({
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: oldId,
    });
    expect(fake.listenerCount()).toBe(0);
    await expect(transport.call("remote", "ping", [])).rejects.toThrow(
      "The native RPC transport was destroyed",
    );

    transport.start();
    expect(fake.listenerCount()).toBe(1);
    const reconnectedCall = transport.call("remote", "ping", []);
    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: oldId, result: "obsolete" },
    });
    const reconnectedId = (fake.posted.at(-1)!.request as { id: string }).id;
    fake.deliver({
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: reconnectedId, result: "pong" },
    });
    await expect(reconnectedCall).resolves.toBe("pong");

    transport.destroy();
    expect(fake.listenerCount()).toBe(0);
  });
});
