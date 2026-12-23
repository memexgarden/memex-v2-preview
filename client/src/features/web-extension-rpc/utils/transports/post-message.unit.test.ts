import { afterEach, describe, expect, it, vi, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  createViewerContentFrameBridgeTransport,
  createViewerContentParentBridge,
} from "@/features/content-viewer/utils/live-web-bridge";
import type {
  RpcCancel,
  RpcContext,
  RpcRequest,
  RpcResponse,
  RpcTransport,
} from "../../types";
import {
  createRpcClient,
  createRpcServer,
  type RpcCallOptions,
} from "../web-extension-rpc";
import {
  PostMessageRpcTransport,
  type PostMessageRpcTransportOptions,
} from "./post-message";

type MessageListener = (event: MessageEvent) => void;

class FakeWindow {
  readonly listeners = new Set<MessageListener>();
  readonly posted: Array<{ data: unknown; targetOrigin: string }> = [];
  peer: FakeWindow | null = null;
  origin: string;
  throwOnPost = false;

  constructor(origin: string) {
    this.origin = origin;
  }

  get window(): Window {
    return this as this & Window;
  }

  addEventListener(type: string, listener: MessageListener): void {
    if (type === "message") {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type: string, listener: MessageListener): void {
    if (type === "message") {
      this.listeners.delete(listener);
    }
  }

  postMessage(data: unknown, targetOrigin = "*"): void {
    if (this.throwOnPost) {
      throw new Error("Target window closed");
    }
    const cloned: unknown = structuredClone(data);
    this.posted.push({ data: cloned, targetOrigin });
    const source = this.peer;
    queueMicrotask(() => {
      if (this.throwOnPost) return;
      this.dispatch(cloned, source, source?.origin ?? this.origin);
    });
  }

  dispatch(
    data: unknown,
    source: FakeWindow | null,
    origin = source?.origin ?? this.origin,
  ): void {
    const event = {
      data,
      source: source?.window ?? null,
      origin,
    } as MessageEvent;
    for (const listener of Array.from(this.listeners)) {
      listener(event);
    }
  }
}

function createWindowPair(
  clientOrigin = "https://app.example",
  serverOrigin = "https://frame.example",
) {
  const clientWindow = new FakeWindow(clientOrigin);
  const serverWindow = new FakeWindow(serverOrigin);
  clientWindow.peer = serverWindow;
  serverWindow.peer = clientWindow;
  return { clientWindow, serverWindow };
}

function serve(transport: RpcTransport, name: string, methods: object) {
  const events = new EventEmitter<unknown>();
  const remoteInterface = { events, ...methods };
  onTestFinished(
    createRpcServer(transport, { [name]: { events, remoteInterface } }),
  );
}

function trackedController() {
  const controller = new AbortController();
  const add = vi.spyOn(controller.signal, "addEventListener");
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  return {
    controller,
    signal: controller.signal,
    abort: (reason?: unknown) => controller.abort(reason),
    listeners: () => add.mock.calls.length - remove.mock.calls.length,
  };
}

function createTransportPair(params?: {
  clientOptions?: Partial<PostMessageRpcTransportOptions>;
  serverOptions?: Partial<PostMessageRpcTransportOptions>;
  clientOrigin?: string;
  serverOrigin?: string;
}) {
  const { clientWindow, serverWindow } = createWindowPair(
    params?.clientOrigin,
    params?.serverOrigin,
  );
  const client = new PostMessageRpcTransport({
    sourceWindow: clientWindow.window,
    targetWindow: serverWindow.window,
    targetOrigin: serverWindow.origin,
    expectedMessageOrigin: serverWindow.origin,
    ...params?.clientOptions,
  });
  const server = new PostMessageRpcTransport({
    sourceWindow: serverWindow.window,
    targetWindow: clientWindow.window,
    targetOrigin: clientWindow.origin,
    expectedMessageOrigin: clientWindow.origin,
    ...params?.serverOptions,
  });
  return { client, server, clientWindow, serverWindow };
}

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PostMessageRpcTransport per-call cancellation", () => {
  it("propagates per-call abort across postMessage without serializing signals and suppresses client observer errors", async () => {
    const { client, server, serverWindow } = createTransportPair();
    const started = Promise.withResolvers<AbortSignal>();
    const onError = vi.fn();

    const events = new EventEmitter<unknown>();
    const remoteInterface = {
      events,
      read(this: { rpcContext: RpcContext }, _query: string) {
        started.resolve(this.rpcContext.signal);
        return new Promise<string>((_resolve, reject) => {
          this.rpcContext.signal.addEventListener(
            "abort",
            () =>
              reject(
                new DOMException("The operation was aborted.", "AbortError"),
              ),
            { once: true },
          );
        });
      },
      echo(
        this: { rpcContext: RpcContext },
        value: { signal?: string | AbortSignal },
      ) {
        return Promise.resolve({
          value,
          aborted: this.rpcContext.signal.aborted,
        });
      },
    };
    const unregister = createRpcServer(server, {
      notes: { remoteInterface, events },
    });
    const rpc = createRpcClient<{
      notes: {
        read(query: string, options?: RpcCallOptions): Promise<string>;
        echo(
          value: { signal?: string | AbortSignal },
          options?: RpcCallOptions,
        ): Promise<{
          value: { signal?: string | AbortSignal };
          aborted: boolean;
        }>;
      };
    }>(client, undefined, { onError });

    const preAborted = trackedController();
    const preReason = new Error("Already closed");
    preAborted.abort(preReason);
    await expect(
      rpc({ signal: preAborted.signal }).notes.read("one"),
    ).rejects.toBe(preReason);
    expect(serverWindow.posted).toHaveLength(0);

    await expect(
      rpc.notes.echo({
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Pass AbortSignal in RPC call options");
    onError.mockClear();

    const caller = trackedController();
    const pending = rpc({ signal: caller.signal }).notes.read("moloch");
    const serverSignal = await started.promise;
    expect(serverSignal.aborted).toBe(false);
    expect(serverWindow.posted[0]?.data).toMatchObject({
      type: "RPC_REQUEST",
      moduleName: "notes",
      methodName: "read",
      args: ["moloch"],
    });
    expect(serverWindow.posted[0]?.data).not.toHaveProperty("signal");

    const abortReason = new Error("Navigation changed");
    caller.abort(abortReason);
    await expect(pending).rejects.toBe(abortReason);
    await flushMicrotasks();

    expect(serverSignal.aborted).toBe(true);
    expect(serverWindow.posted[1]?.data).toMatchObject({
      type: "RPC_CANCEL",
      id: (serverWindow.posted[0].data as RpcRequest).id,
    });
    expect(onError).not.toHaveBeenCalled();
    expect(caller.listeners()).toBe(0);

    await expect(
      rpc({ signal: undefined }).notes.echo({ signal: "plain-text" }),
    ).resolves.toEqual({
      value: { signal: "plain-text" },
      aborted: false,
    });

    unregister();
    client.destroy();
    server.destroy();
  });

  it("cancels streams on abort and on early iterator return without aborting sibling calls", async () => {
    const { client, server } = createTransportPair();
    const serverSignals: AbortSignal[] = [];
    const finallyCount = { count: 0 };
    const chunkGates = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];

    serve(server, "chat", {
      stream(this: { rpcContext: RpcContext }, index: number) {
        const signal = this.rpcContext.signal;
        serverSignals.push(signal);
        return (async function* () {
          try {
            yield `first-${index}`;
            await chunkGates[index].promise;
            signal.throwIfAborted();
            yield `second-${index}`;
          } finally {
            finallyCount.count += 1;
          }
        })();
      },
    });

    const caller = trackedController();
    const first = client.call("chat", "stream", [0], { signal: caller.signal });
    const second = client.call("chat", "stream", [1], {
      signal: caller.signal,
    });
    const firstIter = first[Symbol.asyncIterator]();
    const secondIter = second[Symbol.asyncIterator]();

    await expect(firstIter.next()).resolves.toEqual({
      value: "first-0",
      done: false,
    });
    await expect(secondIter.next()).resolves.toEqual({
      value: "first-1",
      done: false,
    });

    await expect(firstIter.return?.()).resolves.toEqual({
      value: undefined,
      done: true,
    });
    chunkGates[0].resolve();
    await flushMicrotasks();

    expect(serverSignals[0]?.aborted).toBe(true);
    expect(serverSignals[1]?.aborted).toBe(false);
    expect(caller.signal.aborted).toBe(false);

    const waiting = secondIter.next();
    const reason = new Error("Sidebar closed");
    caller.abort(reason);
    await expect(waiting).rejects.toBe(reason);
    chunkGates[1].resolve();
    await flushMicrotasks();

    expect(serverSignals[1]?.aborted).toBe(true);
    expect(finallyCount.count).toBe(2);
    expect(caller.listeners()).toBe(0);

    client.destroy();
    server.destroy();
  });

  it("keeps Rule W intact: cancelling a client call does not stop a submitted server write", async () => {
    const { client, server, clientWindow } = createTransportPair();
    const started = Promise.withResolvers<void>();
    const commitWrite = Promise.withResolvers<void>();
    let writeCompleted = false;

    serve(server, "notes", {
      async save(this: { rpcContext: RpcContext }) {
        started.resolve();
        await commitWrite.promise;
        writeCompleted = true;
        return { saved: true };
      },
    });

    const caller = trackedController();
    const pending = client.call("notes", "save", [], { signal: caller.signal });
    await started.promise;

    caller.abort(new Error("Caller unmounted"));
    await expect(pending).rejects.toThrow("Caller unmounted");
    await flushMicrotasks();

    commitWrite.resolve();
    await flushMicrotasks();

    expect(writeCompleted).toBe(true);
    expect(clientWindow.posted).toHaveLength(0);

    client.destroy();
    server.destroy();
  });
});

describe("PostMessageRpcTransport frame close, peer isolation, and compatibility", () => {
  it("releases pending reads, stream readers, and active server reads when an iframe bridge closes", async () => {
    const parentWindow = new FakeWindow("https://app.example");
    const frameWindow = new FakeWindow("null");
    parentWindow.peer = frameWindow;
    frameWindow.peer = parentWindow;

    const iframe = {
      contentWindow: frameWindow.window,
    } as HTMLIFrameElement;

    const parentBridge = createViewerContentParentBridge({
      iframe,
      frameId: "frame-1",
      parentWindow: parentWindow.window,
    });
    const frameBridge = createViewerContentFrameBridgeTransport({
      config: {
        frameId: "frame-1",
        sourceUrl: "https://example.com/article",
        parentOrigin: "https://app.example",
      },
      sourceWindow: frameWindow.window,
      parentWindow: parentWindow.window,
    });

    const parentReadSignal = Promise.withResolvers<AbortSignal>();
    serve(parentBridge.transport, "pageInteractions", {
      load(this: { rpcContext: RpcContext }) {
        parentReadSignal.resolve(this.rpcContext.signal);
        return new Promise(() => undefined);
      },
    });
    serve(frameBridge.transport, "contentScript", {
      extract() {
        return new Promise(() => undefined);
      },
      stream() {
        return (async function* () {
          yield "chunk-1";
          await new Promise(() => undefined);
        })();
      },
    });

    const frameRead = frameBridge.transport.call(
      "pageInteractions",
      "load",
      [],
    );
    const parentRead = parentBridge.transport.call(
      "contentScript",
      "extract",
      [],
    );
    const parentStream = parentBridge.transport.call(
      "contentScript",
      "stream",
      [],
    );
    const parentStreamIter = parentStream[Symbol.asyncIterator]();
    await expect(parentStreamIter.next()).resolves.toEqual({
      value: "chunk-1",
      done: false,
    });
    const waitingStreamNext = parentStreamIter.next();

    const serverSignal = await parentReadSignal.promise;
    expect(serverSignal.aborted).toBe(false);

    frameBridge.destroy();
    await expect(frameRead).rejects.toThrow("RPC transport destroyed");
    await flushMicrotasks();
    expect(serverSignal.aborted).toBe(true);

    frameWindow.throwOnPost = true;
    parentBridge.transport.cancelActiveRequests();
    parentBridge.transport.rejectPendingCalls(new Error("The page changed"));
    await expect(parentRead).rejects.toThrow("The page changed");
    await expect(waitingStreamNext).rejects.toThrow("The page changed");

    parentBridge.destroy();
    expect(parentWindow.listeners.size).toBe(0);
    expect(frameWindow.listeners.size).toBe(0);
  });

  it("isolates active calls from late, duplicate, and unrelated peer messages", async () => {
    const { client, server, clientWindow, serverWindow } = createTransportPair({
      clientOptions: { targetOrigin: "*", expectedMessageOrigin: "*" },
      serverOptions: { targetOrigin: "*", expectedMessageOrigin: "*" },
    });
    const gate = Promise.withResolvers<string>();
    const signals: AbortSignal[] = [];

    serve(server, "notes", {
      load(this: { rpcContext: RpcContext }) {
        signals.push(this.rpcContext.signal);
        return gate.promise;
      },
    });

    const call = client.call("notes", "load", []);
    await flushMicrotasks();
    const request = serverWindow.posted[0].data as RpcRequest;
    expect(signals).toHaveLength(1);

    serverWindow.dispatch(request, clientWindow, clientWindow.origin);
    await flushMicrotasks();
    expect(signals).toHaveLength(1);

    const intruder = new FakeWindow("https://evil.example");
    const forgedCancel: RpcCancel = { type: "RPC_CANCEL", id: request.id };
    serverWindow.dispatch(forgedCancel, intruder, clientWindow.origin);
    serverWindow.dispatch(forgedCancel, clientWindow, "https://evil.example");
    serverWindow.dispatch(
      { type: "RPC_CANCEL", id: "unknown-id" },
      clientWindow,
      clientWindow.origin,
    );
    await flushMicrotasks();
    expect(signals[0]?.aborted).toBe(false);

    const unrelatedResponse: RpcResponse = {
      type: "RPC_RESPONSE",
      id: "other-id",
      result: "wrong",
    };
    clientWindow.dispatch(unrelatedResponse, serverWindow, serverWindow.origin);
    clientWindow.dispatch(
      { ...unrelatedResponse, id: request.id },
      intruder,
      serverWindow.origin,
    );

    gate.resolve("real-value");
    await expect(call).resolves.toBe("real-value");

    serverWindow.dispatch(forgedCancel, clientWindow, clientWindow.origin);
    await flushMicrotasks();

    client.destroy();
    server.destroy();
  });

  it("remains compatible with old peers that ignore RPC_CANCEL and send late responses", async () => {
    const { clientWindow, serverWindow } = createWindowPair();
    const client = new PostMessageRpcTransport({
      sourceWindow: clientWindow.window,
      targetWindow: serverWindow.window,
      targetOrigin: serverWindow.origin,
      expectedMessageOrigin: serverWindow.origin,
    });

    const receivedByOldPeer: unknown[] = [];
    const replyLate = Promise.withResolvers<void>();
    serverWindow.addEventListener("message", (event) => {
      receivedByOldPeer.push(event.data);
      const message = event.data as Partial<RpcRequest>;
      if (message.type !== "RPC_REQUEST" || typeof message.id !== "string") {
        return;
      }
      const { id } = message;
      void replyLate.promise.then(() => {
        clientWindow.dispatch(
          {
            type: "RPC_RESPONSE",
            id,
            result: "late-old-peer-result",
          } satisfies RpcResponse,
          serverWindow,
          serverWindow.origin,
        );
      });
    });

    const caller = trackedController();
    const call = client.call("notes", "load", ["id-1"], {
      signal: caller.signal,
    });
    await flushMicrotasks();

    caller.abort(new Error("Cancelled locally"));
    await expect(call).rejects.toThrow("Cancelled locally");
    await flushMicrotasks();

    expect(receivedByOldPeer.map((m) => (m as { type: string }).type)).toEqual([
      "RPC_REQUEST",
      "RPC_CANCEL",
    ]);

    replyLate.resolve();
    await flushMicrotasks();

    const nextCall = client.call("notes", "load", ["id-2"]);
    await expect(nextCall).resolves.toBe("late-old-peer-result");
    expect(caller.listeners()).toBe(0);

    client.destroy();
  });

  it("retains zero signal listeners, timers, or window listeners after settlement", async () => {
    vi.useFakeTimers();
    const clientDefault = trackedController();
    const serverDefault = trackedController();
    const { client, server, clientWindow, serverWindow } = createTransportPair({
      clientOptions: { defaultContext: { signal: clientDefault.signal } },
      serverOptions: { defaultContext: { signal: serverDefault.signal } },
    });

    serve(server, "notes", {
      read() {
        return Promise.resolve("ok");
      },
      slow() {
        return new Promise(() => undefined);
      },
      stream() {
        return (async function* () {
          yield 1;
          yield 2;
        })();
      },
    });

    const caller = trackedController();

    const scalarPromise = client.call("notes", "read", [], {
      signal: caller.signal,
      timeoutMs: 5000,
    });
    await vi.runAllTimersAsync();
    await expect(scalarPromise).resolves.toBe("ok");
    expect(caller.listeners()).toBe(0);
    expect(clientDefault.listeners()).toBe(0);
    expect(serverDefault.listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    const streamCall = client.call("notes", "stream", [], {
      signal: caller.signal,
    });
    const values: unknown[] = [];
    const iter = streamCall[Symbol.asyncIterator]();
    await vi.runAllTimersAsync();
    expect(caller.listeners()).toBe(0);
    for (let step = await iter.next(); !step.done; step = await iter.next()) {
      values.push(step.value);
    }
    expect(values).toEqual([1, 2]);
    expect(caller.listeners()).toBe(0);
    expect(clientDefault.listeners()).toBe(0);
    expect(serverDefault.listeners()).toBe(0);

    const timedOut = client.call("notes", "slow", [], {
      signal: caller.signal,
      timeoutMs: 100,
    });
    const outcome = timedOut.then(
      () => null,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(100);
    await expect(outcome).resolves.toEqual(
      new Error("RPC call timeout: notes.slow"),
    );
    expect(caller.listeners()).toBe(0);
    expect(clientDefault.listeners()).toBe(0);
    expect(serverDefault.listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    client.destroy();
    server.destroy();
    expect(clientWindow.listeners.size).toBe(0);
    expect(serverWindow.listeners.size).toBe(0);
  });
});
