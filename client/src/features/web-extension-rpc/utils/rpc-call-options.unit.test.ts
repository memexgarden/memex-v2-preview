import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { RpcContext, RpcCallOptions } from "../types";
import {
  createRpcClient,
  createRpcClientForModule,
  createRpcServer,
} from "./web-extension-rpc";
import { installFakeChromeRuntime } from "./test-fixtures/chrome-ports";
import { DirectRpcTransport } from "./transports/direct";
import { WebExtensionRpcTransport } from "./transports/web-extension";

interface Calls {
  read(
    value?: { signal?: string },
    options?: RpcCallOptions,
  ): Promise<unknown[]>;
  noArgs(): Promise<unknown[]>;
  multiple(
    first: number,
    second: { signal: string },
    options?: RpcCallOptions,
  ): Promise<unknown[]>;
  stream(): AsyncIterableIterator<unknown>;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function trackedController() {
  const controller = new AbortController();
  const add = vi.spyOn(controller.signal, "addEventListener");
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  return {
    signal: controller.signal,
    abort: () => controller.abort(),
    listeners: () => add.mock.calls.length - remove.mock.calls.length,
  };
}

function setupDirect() {
  const owner = trackedController();
  const transport = new DirectRpcTransport({
    defaultContext: { signal: owner.signal, callingTabId: 42 },
  });
  const contexts: RpcContext[] = [];
  const pending = Promise.withResolvers<void>();
  function read(this: { rpcContext: RpcContext }, ...args: unknown[]) {
    contexts.push(this.rpcContext);
    return Promise.resolve(args);
  }
  const events = new EventEmitter<unknown>();
  const remoteInterface = {
    events,
    read,
    noArgs: read,
    multiple: read,
    pending(this: { rpcContext: RpcContext }) {
      contexts.push(this.rpcContext);
      return pending.promise.then(() =>
        this.rpcContext.signal.throwIfAborted(),
      );
    },
    stream(this: { rpcContext: RpcContext }) {
      contexts.push(this.rpcContext);
      return {
        [Symbol.asyncIterator]() {
          return this;
        },
        next: () =>
          pending.promise.then(() => ({ done: true, value: undefined })),
        return: () => Promise.resolve({ done: true, value: undefined }),
      };
    },
  };
  createRpcServer(transport, { rpc: { remoteInterface, events } });
  const client = createRpcClient<{ rpc: Calls & { pending(): Promise<void> } }>(
    transport,
  );
  return { owner, client, contexts, pending, transport };
}

describe("RPC call options", () => {
  it("keeps optional and multiple arguments separate from local options", async () => {
    const { client, contexts, owner, transport } = setupDirect();
    const caller = trackedController();
    const { signal } = caller;
    const data = { signal: signal.constructor.name };
    const module = createRpcClientForModule<{ rpc: Calls }>(transport, "rpc");
    await expect(client({ signal }).rpc.noArgs()).resolves.toEqual([]);
    await expect(module({ signal }).read()).resolves.toEqual([]);
    await expect(client({ signal: undefined }).rpc.read(data)).resolves.toEqual(
      [data],
    );
    await expect(client.rpc.read({ signal: undefined })).resolves.toEqual([
      { signal: undefined },
    ]);
    await expect(client.rpc.multiple(0, data, { signal })).resolves.toEqual([
      0,
      data,
    ]);
    await expect(client.rpc.multiple(0, data)).resolves.toEqual([0, data]);
    expect(contexts.every((context) => context.callingTabId === 42)).toBe(true);
    expect(caller.listeners()).toBe(0);
    expect(owner.listeners()).toBe(0);
  });

  it("does not enter the method for a pre-aborted default or caller", async () => {
    const { owner, client, contexts } = setupDirect();
    const caller = trackedController();
    caller.abort();
    await expect(client({ signal: caller.signal }).rpc.noArgs()).rejects.toBe(
      caller.signal.reason,
    );
    await expect(
      client({ signal: caller.signal }).rpc.stream().next(),
    ).rejects.toBe(caller.signal.reason);
    owner.abort();
    await expect(client.rpc.noArgs()).rejects.toBe(owner.signal.reason);
    expect(contexts).toHaveLength(0);
  });

  it("detaches one pending read while an independent write finishes", async () => {
    const { owner, client, contexts, pending } = setupDirect();
    const caller = trackedController();
    const read = client({ signal: caller.signal }).rpc.pending();
    const write = client.rpc.pending();
    caller.abort();
    expect(contexts[0].signal.aborted).toBe(true);
    expect(contexts[1].signal.aborted).toBe(false);
    pending.resolve();
    await expect(read).rejects.toBe(caller.signal.reason);
    await expect(write).resolves.toBeUndefined();
    expect(owner.listeners()).toBe(0);
  });

  it("releases a waiting consumer when a generator queues return behind next", async () => {
    const { owner, transport, pending } = setupDirect();
    const events = new EventEmitter<unknown>();
    const remoteInterface = {
      events,
      async *stream() {
        await pending.promise;
        yield owner.signal.aborted;
      },
    };
    createRpcServer(transport, { generator: { events, remoteInterface } });
    const call = transport.call("generator", "stream", []);
    const iterator = call[Symbol.asyncIterator]();
    const next = iterator.next();
    await expect(iterator.return?.()).resolves.toMatchObject({ done: true });
    await expect(next).resolves.toMatchObject({ done: true });
    pending.resolve();
  });

  it("keeps a promised iterator's RPC signal live until iteration ends", async () => {
    const { owner, transport } = setupDirect();
    const caller = trackedController();
    const events = new EventEmitter<unknown>();
    async function* read(context: RpcContext) {
      context.signal.throwIfAborted();
      yield context.callingTabId;
      context.signal.throwIfAborted();
    }
    const remoteInterface = {
      events,
      stream(this: { rpcContext: RpcContext }) {
        return Promise.resolve(read(this.rpcContext));
      },
    };
    createRpcServer(transport, { deferred: { events, remoteInterface } });
    const client = createRpcClient<{
      deferred: {
        stream(): Promise<AsyncIterableIterator<number | undefined>>;
      };
    }>(transport);
    const stream = await client({ signal: caller.signal }).deferred.stream();
    await expect(stream.next()).resolves.toEqual({ done: false, value: 42 });
    await expect(stream.next()).resolves.toMatchObject({ done: true });
    expect(owner.listeners()).toBe(0);
    expect(caller.listeners()).toBe(0);

    const cancelled = await client({ signal: caller.signal }).deferred.stream();
    await expect(cancelled.next()).resolves.toMatchObject({ done: false });
    caller.abort();
    await expect(cancelled.next()).rejects.toBe(caller.signal.reason);
    expect(owner.listeners()).toBe(0);
  });

  it("rejects a pending read if the producer closes without settling next", async () => {
    const { client, owner, pending } = setupDirect();
    const caller = trackedController();
    const stream = client({ signal: caller.signal }).rpc.stream();
    const next = stream.next();
    caller.abort();
    await expect(next).rejects.toBe(caller.signal.reason);
    expect(owner.listeners()).toBe(0);
    pending.resolve();
  });

  it("releases an aborted read when a generator blocks both next and return", async () => {
    vi.useFakeTimers();
    const { owner, transport, pending } = setupDirect();
    const caller = trackedController();
    const events = new EventEmitter<unknown>();
    const remoteInterface = {
      events,
      async *stream() {
        await pending.promise;
        yield owner.signal.aborted;
      },
    };
    createRpcServer(transport, { blocked: { events, remoteInterface } });
    const call = transport.call("blocked", "stream", [], {
      signal: caller.signal,
    });
    const next = call[Symbol.asyncIterator]().next();
    caller.abort();
    const rejected = expect(next).rejects.toBe(caller.signal.reason);
    await vi.advanceTimersByTimeAsync(0);
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
    expect(owner.listeners()).toBe(0);
    pending.resolve();
  });

  it("closes a pending direct next even if the producer ignores its signal", async () => {
    const { owner, client, contexts, pending } = setupDirect();
    const caller = trackedController();
    const iterator = client({ signal: caller.signal }).rpc.stream();
    const next = iterator.next();
    await iterator.return?.();
    expect(contexts[0].signal.aborted).toBe(true);
    expect(owner.listeners()).toBe(0);
    expect(caller.listeners()).toBe(0);
    await expect(next).resolves.toMatchObject({ done: true });
    pending.resolve();
  });
});

describe("extension call lifetime", () => {
  it("closes waiting readers before and after the first response", async () => {
    vi.useFakeTimers();
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({});
    for (const first of [false, true]) {
      const call = transport.call("rpc", "stream", []);
      const iterator = call[Symbol.asyncIterator]();
      const connection = connections.at(-1)!;
      if (first) {
        connection.sendFromServer({
          stream: true,
          result: connection.client.name,
        });
        await iterator.next();
      }
      const next = iterator.next();
      await vi.advanceTimersByTimeAsync(0);
      await iterator.return?.();
      expect(connection.client.onMessage.listenerCount).toBe(0);
      expect(connection.client.onDisconnect.listenerCount).toBe(0);
      await expect(next).resolves.toMatchObject({ done: true });
      expect(connection.isClosed()).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("stops retries on iterator return and leaves the runtime channel usable", async () => {
    vi.useFakeTimers();
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({
      enableFatalRuntimeChannelCircuitBreaker: true,
    });
    const call = transport.call("rpc", "stream", []);
    const iterator = call[Symbol.asyncIterator]();
    const next = iterator.next();
    connections[0].closeFromServer("Could not establish connection");
    await vi.advanceTimersByTimeAsync(500);
    await iterator.return?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(connections).toHaveLength(1);
    await expect(next).resolves.toMatchObject({ done: true });
    expect(transport.isFatalRuntimeChannelCircuitOpen()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("RPC request data", () => {
  it("rejects a lone or misplaced signal before opening a port", async () => {
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({});
    const client = createRpcClient<{
      rpc: { read(value: unknown): Promise<unknown> };
    }>(transport);
    const { signal } = new AbortController();
    await expect(client.rpc.read({ signal })).rejects.toThrow(TypeError);
    await expect(client.rpc.read({ items: [{ signal }] })).rejects.toThrow(
      TypeError,
    );
    await expect(client.rpc.read(signal)).rejects.toThrow(TypeError);
    expect(connections).toHaveLength(0);
  });

  it("rejects a context signal in response data before Chrome can clone it", async () => {
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({});
    const events = new EventEmitter<unknown>();
    const remoteInterface = {
      events,
      read(this: { rpcContext: RpcContext }) {
        return Promise.resolve(this.rpcContext);
      },
    };
    createRpcServer(transport, { rpc: { events, remoteInterface } });
    await expect(transport.call("rpc", "read", [])).rejects.toThrow(
      "AbortSignal",
    );
    expect(connections[0].isClosed()).toBe(true);
  });

  it("preserves signal data and uses extraRetries without a timeout or signal", async () => {
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({});
    const client = createRpcClient<{ rpc: Calls }>(transport);
    const data = { signal: AbortSignal.name };
    const call = client.rpc.read(data, { extraRetries: 0 });
    expect(connections[0].requests[0]).toMatchObject({ args: [data] });
    connections[0].closeFromServer("Could not establish connection");
    await expect(call).rejects.toThrow("Could not establish connection");
    expect(connections).toHaveLength(1);
  });

  it("keeps default cancellation unless explicitly cleared", async () => {
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({});
    const caller = trackedController();
    caller.abort();
    const client = createRpcClient<{ rpc: Calls }>(transport, {
      signal: caller.signal,
    });
    await expect(client.rpc({}).noArgs()).rejects.toBe(caller.signal.reason);
    const call = client.rpc({ signal: undefined }).noArgs();
    expect(connections).toHaveLength(1);
    expect(connections[0].requests[0]).toMatchObject({ args: [] });
    connections[0].sendFromServer({ result: connections[0].requests });
    await expect(call).resolves.toEqual(connections[0].requests);
  });

  it("closes the server iterator while next is pending and releases both ports", async () => {
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({});
    const events = new EventEmitter<unknown>();
    const started = Promise.withResolvers<void>();
    const returned = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<IteratorResult<unknown>>();
    const remoteInterface = {
      events,
      stream() {
        return {
          [Symbol.asyncIterator]() {
            return this;
          },
          next() {
            started.resolve();
            return pending.promise;
          },
          return() {
            returned.resolve();
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };
    createRpcServer(transport, { rpc: { events, remoteInterface } });
    const caller = trackedController();
    const client = createRpcClient<{ rpc: Calls }>(transport);
    const iterator = client({ signal: caller.signal }).rpc.stream();
    const next = iterator.next();
    await started.promise;
    caller.abort();
    await expect(next).rejects.toBe(caller.signal.reason);
    await returned.promise;
    for (const port of [connections[0].client, connections[0].server]) {
      expect(port.onMessage.listenerCount).toBe(0);
      expect(port.onDisconnect.listenerCount).toBe(0);
    }
    expect(caller.listeners()).toBe(0);
    pending.resolve({ done: true, value: undefined });
  });
});

describe("RPC resource cleanup", () => {
  it("frees both owners when the method throws, rejects or ends a stream", async () => {
    const { owner, client, transport, pending } = setupDirect();
    const caller = trackedController();
    const { signal } = caller;
    const events = new EventEmitter<unknown>();
    const error = new Error(transport.constructor.name);
    const remoteInterface = {
      events,
      fail() {
        throw error;
      },
      reject() {
        return Promise.reject(error);
      },
    };
    createRpcServer(transport, { errors: { events, remoteInterface } });
    expect(() => transport.call("errors", "fail", [], { signal })).toThrow(
      error,
    );
    await expect(
      transport.call("errors", "reject", [], { signal }),
    ).rejects.toBe(error);
    pending.resolve();
    await expect(client.rpc({ signal }).stream().next()).resolves.toMatchObject(
      { done: true },
    );
    expect(owner.listeners()).toBe(0);
    expect(caller.listeners()).toBe(0);
  });

  it("cancels backoff without treating the reason as a broken runtime", async () => {
    vi.useFakeTimers();
    const { connections } = installFakeChromeRuntime();
    const onError = vi.fn();
    const transport = new WebExtensionRpcTransport({
      onError,
      enableFatalRuntimeChannelCircuitBreaker: true,
    });
    const caller = new AbortController();
    const reason = new Error("Extension context invalidated");
    const call = transport.call("rpc", "read", [], {
      signal: caller.signal,
      extraRetries: 1,
    });
    connections[0].closeFromServer("Could not establish connection");
    await vi.advanceTimersByTimeAsync(500);
    caller.abort(reason);
    await expect(call).rejects.toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
    expect(onError).not.toHaveBeenCalled();
    expect(transport.isFatalRuntimeChannelCircuitOpen()).toBe(false);
    const next = transport.call("rpc", "read", []);
    connections[1].sendFromServer({ result: connections[1].client.name });
    await expect(next).resolves.toBe(connections[1].client.name);
  });

  it("releases a pending call when the transport is destroyed", async () => {
    vi.useFakeTimers();
    const { connections } = installFakeChromeRuntime();
    const transport = new WebExtensionRpcTransport({});
    const caller = trackedController();
    const call = transport.call("rpc", "read", [], { signal: caller.signal });
    transport.destroy();
    await expect(call).rejects.toMatchObject({ name: "AbortError" });
    expect(connections[0].isClosed()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(caller.listeners()).toBe(0);
  });
});
