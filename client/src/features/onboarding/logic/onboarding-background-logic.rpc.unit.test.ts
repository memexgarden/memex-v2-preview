import { describe, expect, it, onTestFinished, vi } from "vitest";
import { lazyBackgroundModule } from "@/features/core/live/background-worker/lazy-module";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import { createWebExtensionRpcServerListener } from "@/features/web-extension-rpc/utils/transports/web-extension-server";
import type { OnboardingBackgroundRemoteInterface } from "./types";
import { setupOnboardingBackgroundLogic } from "./test-onboarding-background-logic";

const PERMISSION_PAGE =
  "chrome-extension://memex/options.html?request_permissions=auto-update";

function setupOnDemandModule(
  options: Parameters<typeof setupOnboardingBackgroundLogic>[0] = {},
) {
  const context = setupOnboardingBackgroundLogic(options);
  const load = Promise.withResolvers<void>();
  const lazy = lazyBackgroundModule(
    { captureError: vi.fn() },
    async () => {
      await load.promise;
      return context.logic;
    },
    {
      closeCurrentTab: "call",
      getTabId: "call",
      requestAutoUpdatePermission: "call",
    } as Parameters<typeof lazyBackgroundModule<typeof context.logic>>[2],
  );
  onTestFinished(() => lazy.module.cleanup());
  return { ...context, module: lazy.module, finishLoad: load.resolve };
}

/** The extension transport, with a client in each tab. */
function setupTabs(options?: Parameters<typeof setupOnDemandModule>[0]) {
  const context = setupOnDemandModule(options);
  const sender: { callingTabId?: number } = {};
  installFakeChromeRuntime(sender);
  const transport = new WebExtensionRpcTransport({});
  const unregister = createRpcServer(transport, { onboarding: context.module });
  const client = createRpcClient<{
    onboarding: OnboardingBackgroundRemoteInterface;
  }>(transport);
  onTestFinished(() => {
    unregister();
    transport.destroy();
    vi.unstubAllGlobals();
  });
  return {
    ...context,
    callFromTab: (
      tabId: number,
      method: "closeCurrentTab" | "requestAutoUpdatePermission",
    ) => {
      // The port takes its sender when the call connects, before this returns.
      sender.callingTabId = tabId;
      return client.onboarding[method]!();
    },
  };
}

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

  it("gives each handler the tab of its own call while the module loads", async () => {
    const { calls, callFromTab, finishLoad } = setupTabs();

    const pending = [
      callFromTab(11, "closeCurrentTab"),
      callFromTab(22, "requestAutoUpdatePermission"),
      callFromTab(33, "closeCurrentTab"),
      callFromTab(44, "requestAutoUpdatePermission"),
    ];
    finishLoad();
    await Promise.all(pending);

    expect(calls).toEqual([
      "close 11",
      `popup ${PERMISSION_PAGE}&tabId=22`,
      "close 33",
      `popup ${PERMISSION_PAGE}&tabId=44`,
    ]);
  });

  it("closes the tab of a call while the close of another tab waits", async () => {
    const firstClose = Promise.withResolvers<void>();
    const { calls, callFromTab, finishLoad } = setupTabs({
      onCloseTab: async (tabId) => {
        if (tabId === 11) await firstClose.promise;
      },
    });
    finishLoad();
    let isFirstClosed = false;

    const first = callFromTab(11, "closeCurrentTab").then(() => {
      isFirstClosed = true;
    });
    await vi.waitFor(() => expect(calls).toEqual(["close 11"]));
    await callFromTab(22, "closeCurrentTab");

    expect(calls).toEqual(["close 11", "close 22"]);
    expect(isFirstClosed).toBe(false);
    firstClose.resolve();
    await first;
    expect(calls).toEqual(["close 11", "close 22"]);
  });

  it("tells only the caller that its tab did not close", async () => {
    const { callFromTab, finishLoad } = setupTabs({
      onCloseTab: async (tabId) => {
        if (tabId === 11) throw new Error("No tab with id: 11.");
      },
    });
    finishLoad();

    const results = await Promise.allSettled([
      callFromTab(11, "closeCurrentTab"),
      callFromTab(22, "closeCurrentTab"),
    ]);

    expect(results).toMatchObject([
      { status: "rejected", reason: { message: "No tab with id: 11." } },
      { status: "fulfilled" },
    ]);
  });

  it("closes no tab and names no tab for a direct call without a caller", async () => {
    const { calls, logic, module, finishLoad } = setupOnDemandModule();
    finishLoad();

    for (const remote of [logic.remoteInterface, module.remoteInterface]) {
      const { closeCurrentTab, requestAutoUpdatePermission } = remote;
      await closeCurrentTab?.();
      await requestAutoUpdatePermission();
    }

    expect(calls).toEqual([
      `popup ${PERMISSION_PAGE}`,
      `popup ${PERMISSION_PAGE}`,
    ]);
  });

  it("does not report the page of the web app as a closed tab", async () => {
    const { calls, module, finishLoad } = setupOnDemandModule({
      skipExtensionSetup: true,
    });
    const transport = new DirectRpcTransport({
      defaultContext: { callingTabId: 1 },
    });
    const unregister = createRpcServer(transport, { onboarding: module });
    onTestFinished(() => {
      unregister();
      transport.destroy();
    });
    const { onboarding } = createRpcClient<{
      onboarding: OnboardingBackgroundRemoteInterface;
    }>(transport);
    finishLoad();

    await expect(onboarding.getTabId()).resolves.toBe(1);
    await onboarding.closeCurrentTab?.();

    expect(calls).toEqual([]);
  });
});
