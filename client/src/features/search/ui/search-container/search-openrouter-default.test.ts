import { expect, it, vi } from "vitest";
import { setupSearchApp } from "./test-search-app";

it("saves OpenRouter as the default when it is chosen in the agent setup", async () => {
  const onRequestModeChange = vi.fn();
  const { logic, globalLogic, bgModules } = await setupSearchApp(undefined, {
    onRequestModeChange,
  });
  const overlay = () => globalLogic.fullScreenOverlayStore.getSnapshot();
  const storedDefault = async () =>
    (await bgModules.settings.getSettings())?.aiChat.config
      .externalAgentLaunchPreference;
  await logic.initialize();
  await logic.openConfiguredExternalAgentChat();
  expect(logic.state.isExternalAgentConnectionGateOpen).toBe(true);

  logic.continueRequestWithOpenRouter();

  expect(logic.state.isExternalAgentConnectionGateOpen).toBe(false);
  expect(overlay()).toMatchObject({
    type: "ai-provider-connection-required",
    props: { provider: "openrouter" },
  });
  expect(onRequestModeChange).not.toHaveBeenCalled();
  expect(await storedDefault()).toBeNull();

  const { onConnected } = overlay()!.props as { onConnected: () => void };
  globalLogic.hideFullScreenOverlay();
  onConnected();

  expect(onRequestModeChange).toHaveBeenCalledExactlyOnceWith({
    nextMode: "ask",
    query: "",
  });
  await expect
    .poll(storedDefault)
    .toEqual({ provider: "openrouter", destination: "web" });
  // The next Ask reads the app's copy, which changes after the stored one.
  await expect
    .poll(
      () =>
        globalLogic.plugins.settings.state.settings?.aiChat.config
          .externalAgentLaunchPreference,
    )
    .toEqual({ provider: "openrouter", destination: "web" });

  // The key is not connected here, so the next Ask asks for it and nothing else.
  await logic.openConfiguredExternalAgentChat();
  expect(logic.state.isExternalAgentConnectionGateOpen).toBe(false);
  expect(overlay()).toMatchObject({ props: { provider: "openrouter" } });
});
