import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { installFakeChromeRuntime } from "../test-fixtures/chrome-ports";
import { createRpcClient, createRpcServer } from "../web-extension-rpc";
import {
  isFatalRpcRuntimeChannelError,
  WebExtensionRpcTransport,
} from "./web-extension";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const { connections } = installFakeChromeRuntime();
  const serverReport = vi.fn();
  const clientReport = vi.fn();
  const server = new WebExtensionRpcTransport({ onError: serverReport });
  const transport = new WebExtensionRpcTransport({
    onError: clientReport,
    enableFatalRuntimeChannelCircuitBreaker: true,
  });
  const pending = Promise.withResolvers<void>();
  const events = new EventEmitter<unknown>();
  const remoteInterface = {
    events,
    read: () => pending.promise,
    async *stream() {
      yield events.constructor.name;
      await pending.promise;
    },
  };
  createRpcServer(server, { rpc: { events, remoteInterface } });
  const client = createRpcClient<{ rpc: typeof remoteInterface }>(transport);
  return {
    client,
    connections,
    pending,
    server,
    serverReport,
    clientReport,
    transport,
  };
}

describe("extension RPC error ownership", () => {
  it("reports a delivered failure only at the caller and keeps its cause local", async () => {
    const { client, pending, serverReport, clientReport } = setup();
    const failure = Object.assign(
      new Error("Read failed", { cause: new Error("private") }),
      {
        errorCode: "forbidden",
        reported: true,
      },
    );
    const call = client.rpc.read();
    const rejection = expect(call).rejects.toMatchObject({
      message: failure.message,
      errorCode: failure.errorCode,
    });
    await vi.advanceTimersByTimeAsync(0);
    pending.reject(failure);
    await rejection;
    expect(clientReport).toHaveBeenCalledTimes(1);
    const [delivered] = clientReport.mock.calls[0];
    expect(delivered).not.toHaveProperty("cause");
    expect(delivered).not.toHaveProperty("reported");
    expect(serverReport).not.toHaveBeenCalled();
  });

  it("reports a stream failure once even with several waiting readers", async () => {
    const { client, pending, serverReport, clientReport } = setup();
    const stream = client.rpc.stream();
    await expect(stream.next()).resolves.toMatchObject({ done: false });
    const failure = new Error("Stream failed");
    const readers = [stream.next(), stream.next()];
    pending.reject(failure);
    for (const next of readers)
      await expect(next).rejects.toThrow(failure.message);
    await expect(stream.next()).rejects.toThrow(failure.message);
    expect(clientReport).toHaveBeenCalledTimes(1);
    expect(serverReport).not.toHaveBeenCalled();
  });

  it.each(["read", "stream"] as const)(
    "captures a late %s rejection after disconnect at the producer",
    async (method) => {
      const { client, pending, serverReport, clientReport } = setup();
      const caller = new AbortController();
      const rpc = client({ signal: caller.signal }).rpc;
      const stream = method === "stream" ? rpc.stream() : undefined;
      if (stream) await stream.next();
      const waiting = stream ? stream.next() : rpc.read();
      await vi.advanceTimersByTimeAsync(0);
      caller.abort();
      await expect(waiting).rejects.toBe(caller.signal.reason);
      const failure = new Error("Failed after disconnect");
      pending.reject(failure);
      await vi.advanceTimersByTimeAsync(0);
      expect(clientReport).not.toHaveBeenCalled();
      expect(serverReport).toHaveBeenCalledExactlyOnceWith(failure, {
        moduleName: "rpc",
        methodName: method,
      });
    },
  );

  it("keeps an interrupted read quiet", async () => {
    const { client, pending, serverReport, clientReport } = setup();
    const caller = new AbortController();
    const waiting = client({ signal: caller.signal }).rpc.read();
    await vi.advanceTimersByTimeAsync(0);
    caller.abort();
    await expect(waiting).rejects.toBe(caller.signal.reason);
    pending.reject(caller.signal.reason);
    await vi.advanceTimersByTimeAsync(0);
    expect(clientReport).not.toHaveBeenCalled();
    expect(serverReport).not.toHaveBeenCalled();
  });

  it.each(["read", "stream"] as const)(
    "reports a local %s deadline once as TimeoutError",
    async (method) => {
      const { client, pending, serverReport, clientReport, connections } =
        setup();
      const timeoutMs = 250;
      const rpc = client({ timeoutMs }).rpc;
      const stream = method === "stream" ? rpc.stream() : undefined;
      if (stream) await stream.next();
      const waiting = stream ? stream.next() : rpc.read();
      const failure = waiting.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(timeoutMs);
      const error = await failure;
      expect(error).toMatchObject({
        code: "ETIMEDOUT",
        message: `RPC call timeout: rpc.${method} (${timeoutMs}ms)`,
      });
      expect(clientReport).toHaveBeenCalledExactlyOnceWith(error, {
        moduleName: "rpc",
        methodName: method,
      });
      pending.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(serverReport).not.toHaveBeenCalled();
      expect(connections[0].isClosed()).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("reports a broken stream port even without a waiting reader", async () => {
    const { client, server, serverReport, clientReport, pending } = setup();
    const stream = client.rpc.stream();
    await stream.next();
    server.destroy();
    await vi.advanceTimersByTimeAsync(0);
    expect(clientReport).toHaveBeenCalledTimes(1);
    await expect(stream.next()).rejects.toThrow(
      "Port disconnected unexpectedly",
    );
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(serverReport).not.toHaveBeenCalled();
  });

  it("reports a peer rejection that claims to be reported", async () => {
    const { connections } = installFakeChromeRuntime();
    const clientReport = vi.fn();
    const client = new WebExtensionRpcTransport({ onError: clientReport });
    const call = client.call("rpc", "read", []);
    const failure = new Error("Permission denied");
    connections[0].sendFromServer({
      type: "RPC_RESPONSE",
      id: connections[0].client.name.slice("rpc-call:".length),
      error: { message: failure.message, reported: true, cause: "private" },
    });
    await expect(call).rejects.toThrow(failure.message);
    expect(clientReport).toHaveBeenCalledTimes(1);
    const [delivered] = clientReport.mock.calls[0];
    expect(delivered).not.toHaveProperty("reported");
    expect(delivered).not.toHaveProperty("cause");
  });

  it("reports an AbortError when the caller is still active", async () => {
    const { client, pending, serverReport, clientReport } = setup();
    const failure = new DOMException("Independent cancellation", "AbortError");
    const call = client.rpc.read();
    await vi.advanceTimersByTimeAsync(0);
    pending.reject(failure);
    await expect(call).rejects.toThrow(failure.message);
    expect(clientReport).toHaveBeenCalledTimes(1);
    expect(serverReport).not.toHaveBeenCalled();
  });

  it("keeps a delivered error reportable when its message names a broken channel", async () => {
    const { client, pending, clientReport, serverReport, transport } = setup();
    const failure = new Error("Could not establish connection");
    const call = client.rpc.read();
    await vi.advanceTimersByTimeAsync(0);
    pending.reject(failure);
    await expect(call).rejects.toThrow(failure.message);
    expect(clientReport).toHaveBeenCalledTimes(1);
    expect(isFatalRpcRuntimeChannelError(clientReport.mock.calls[0][0])).toBe(
      false,
    );
    expect(transport.isFatalRuntimeChannelCircuitOpen()).toBe(false);
    expect(serverReport).not.toHaveBeenCalled();
  });
});
