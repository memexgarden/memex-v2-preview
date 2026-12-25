import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RpcRequest } from "../../types";
import { installFakeChromeRuntime } from "../test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "./web-extension";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Sends a call that may be repeated, with the options of a web page. */
function callRepeatable() {
  const { connections } = installFakeChromeRuntime();
  const onError = vi.fn();
  const transport = new WebExtensionRpcTransport({
    enableFatalRuntimeChannelCircuitBreaker: true,
    onError,
  });
  const result = transport
    .call("notes", "load", [], { repeatable: true })
    .catch((error: Error) => error.message);
  const respond = (index: number, response: Record<string, unknown>) => {
    const { id } = connections[index].requests[0] as RpcRequest;
    connections[index].sendFromServer({
      type: "RPC_RESPONSE",
      id,
      ...response,
    });
  };
  return { connections, onError, transport, result, respond };
}

const passRetryDelays = () => vi.advanceTimersByTimeAsync(5_000);

it.each(["The message port closed.", undefined])(
  "sends a repeatable call again after a broken connection (%s)",
  async (reason) => {
    const { connections, onError, transport, result, respond } =
      callRepeatable();
    connections[0].closeFromServer(reason);
    await passRetryDelays();
    respond(1, { result: 1 });

    expect(await result).toBe(1);
    expect(transport.isFatalRuntimeChannelCircuitOpen()).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  },
);

it("opens the circuit for a repeatable call when the extension is gone", async () => {
  const { connections, onError, transport, result } = callRepeatable();
  connections[0].closeFromServer("Extension context invalidated.");
  await passRetryDelays();

  expect(await result).toBe(
    "Port disconnected: Extension context invalidated.",
  );
  expect(connections).toHaveLength(1);
  expect(transport.isFatalRuntimeChannelCircuitOpen()).toBe(true);
  expect(onError).toHaveBeenCalledTimes(1);
});

it("does not repeat a repeatable call that the background answered with an error", async () => {
  const { connections, onError, result, respond } = callRepeatable();
  respond(0, { error: { message: "Read failed" } });
  await passRetryDelays();

  expect(await result).toBe("Read failed");
  expect(connections).toHaveLength(1);
  expect(onError).toHaveBeenCalledTimes(1);
});
