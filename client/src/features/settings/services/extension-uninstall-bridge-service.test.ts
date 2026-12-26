// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { ExtensionUninstallBridgeService } from "./extension-uninstall-bridge-service";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The DOM of the test does not pass the port and the sender to listeners. */
function deliverPageMessages() {
  vi.spyOn(window, "postMessage").mockImplementation(((
    data: unknown,
    _origin: string,
    ports: MessagePort[],
  ) => {
    window.dispatchEvent(
      new MessageEvent("message", { source: window, data, ports }),
    );
  }) as typeof window.postMessage);
}

it("asks the installed extension to remove itself", async () => {
  deliverPageMessages();
  const bridge = new ExtensionUninstallBridgeService({ window });
  const uninstallSelf = vi.fn(async () => undefined);
  const disconnect = bridge.setupSelfUninstallBridge(uninstallSelf);

  await bridge.requestSelfUninstall();

  expect(uninstallSelf).toHaveBeenCalledTimes(1);
  disconnect();
});

it("gives the caller the reason when the extension cannot start", async () => {
  deliverPageMessages();
  const bridge = new ExtensionUninstallBridgeService({ window });
  const disconnect = bridge.setupSelfUninstallBridge(() => {
    throw new Error("The browser refused");
  });

  await expect(bridge.requestSelfUninstall()).rejects.toThrow(
    "The browser refused",
  );
  disconnect();
});

it("stops the wait when no extension answers", async () => {
  vi.useFakeTimers();
  const bridge = new ExtensionUninstallBridgeService({ window });
  const request = bridge.requestSelfUninstall({ timeoutMs: 500 });
  const failure = expect(request).rejects.toThrow(
    "Installed extension did not respond to uninstall request",
  );

  await vi.advanceTimersByTimeAsync(500);

  await failure;
});

it("fails without a browser window", async () => {
  const bridge = new ExtensionUninstallBridgeService({ window: undefined });

  await expect(bridge.requestSelfUninstall()).rejects.toThrow(
    "Extension uninstall bridge is not available",
  );
});
