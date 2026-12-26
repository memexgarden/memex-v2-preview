import { expect, it, onTestFinished, vi } from "vitest";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { setupStandby } from "@/features/in-page-ui/ui/standby/test-in-page-standby";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { main } from "./content-script-shared";

// The build makes these styles.
vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => {},
}));

it("replays the first click only when the sidebar listens, also when it mounts last", async () => {
  const standby = await setupStandby();
  const { background, logic, received, starts } = standby;
  await vi.waitFor(() => expect(logic.state.isPageUnsaved).toBe(true));
  logic.openActions();
  const [{ handoff }] = starts;
  // The tab answers calls too, so its modules need a transport of their own.
  const tab = new DirectRpcTransport();
  const listenInTab = tab.on;
  const rpcTransport = Object.assign(tab, {
    call: background.call,
    on: ((moduleName, ...rest) =>
      background.events.has(moduleName)
        ? background.on(moduleName, ...rest)
        : listenInTab(moduleName, ...rest)) as typeof tab.on,
    isFatalRuntimeChannelCircuitOpen: () => false,
  });
  const host = globalThis as Partial<Record<"__memex_cleanup", () => void>>;
  onTestFinished(() => host.__memex_cleanup?.());

  let globalLogic!: ContentScriptGlobalUILogic;
  let handleSidebarReady: (() => void) | undefined;
  const start = main({
    standby: { ...handoff, rpcTransport },
    mountUi: async (context) => {
      ({ globalLogic, onSidebarReady: handleSidebarReady } = context);
      return { dispose: async () => {} };
    },
  });
  await vi.waitFor(() =>
    expect(globalLogic?.state).toMatchObject({
      loadState: "success",
      csLoadState: "success",
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(logic.state.isUiReady).toBe(false);

  globalLogic.events.listen((event) => void received.push(event));
  handleSidebarReady?.();
  await start;
  expect(logic.state.isUiReady).toBe(true);
  expect(received).toEqual([{ type: "sidebarOpen", mode: "ribbon" }]);
});
