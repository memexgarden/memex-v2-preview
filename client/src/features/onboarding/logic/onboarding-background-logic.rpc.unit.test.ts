import { describe, expect, it, vi } from "vitest";
import { lazyBackgroundModule } from "@/features/core/live/background-worker/lazy-module";
import { createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createWebExtensionRpcServerListener } from "@/features/web-extension-rpc/utils/transports/web-extension-server";
import { setupOnboardingBackgroundLogic } from "./test-onboarding-background-logic";

describe("OnboardingBackgroundLogic over RPC", () => {
  function callFromTab(module: unknown, tabId: number) {
    const transport = new DirectRpcTransport();
    createRpcServer(transport, { onboarding: module } as never);
    const listener = createWebExtensionRpcServerListener({
      portNamePrefix: "rpc",
      registry: transport.registry,
      trace: () => undefined,
    });
    return (methodName: string, args: unknown[] = []) =>
      new Promise<Record<string, unknown>>((resolve) => {
        let onMessage: ((message: unknown) => void) | undefined;
        listener({
          name: "rpc1",
          sender: { tab: { id: tabId } },
          onMessage: {
            addListener: (handler: (message: unknown) => void) => {
              onMessage = handler;
            },
          },
          onDisconnect: { addListener() {}, removeListener() {} },
          postMessage: resolve,
        } as never);
        onMessage?.({
          type: "RPC_REQUEST",
          id: "1",
          moduleName: "onboarding",
          methodName,
          args,
        });
      });
  }

  it.each(["eager", "lazy"])(
    "returns the ID of the calling tab (%s module)",
    async (mode) => {
      const { logic } = setupOnboardingBackgroundLogic();
      const module =
        mode === "eager"
          ? logic
          : lazyBackgroundModule(
              { captureError: vi.fn() } as never,
              async () => logic as never,
              { getTabId: "call" } as never,
            ).module;

      const response = await callFromTab(module, 42)("getTabId");

      expect(JSON.stringify(response)).toContain("42");
    },
  );

  it("opens the settings page with the update request", async () => {
    const context = setupOnboardingBackgroundLogic();

    await callFromTab(context.logic, 42)("openOptionsPage", [
      { requestAutoUpdate: true },
    ]);

    expect(context.calls).toEqual([
      "open chrome-extension://memex/options.html?request_auto_update=true",
    ]);
  });
});
