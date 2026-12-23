// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import { defaultSettings } from "@/features/settings/ui/test-settings-global-plugin";
import { fixtureResults, startDashboard } from "./test-search-logic";

const OPENROUTER: AiProviderConnectionSummary = {
  id: "openrouter-connection",
  provider: "openrouter",
  authMode: "api_key",
  status: "connected",
};

async function setup(connections: AiProviderConnectionSummary[] = []) {
  const onRequestModeChange = vi.fn();
  const harness = await startDashboard({
    inputs: { onRequestModeChange },
    pages: [{ results: fixtureResults }],
  });
  const { logic, globalLogic } = harness;
  const settings = defaultSettings();
  settings.aiChat.config.aiProviderConnections = connections;
  globalLogic.plugins.settings.applyViewerBridgeSnapshot({ settings });
  const mentionedIds: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "dashboardMentionRequested" && event.contentEntityId)
      mentionedIds.push(event.contentEntityId);
  });
  /** Ends the key form as the overlay does when the key is saved. */
  const connectKey = () => {
    const props = globalLogic.fullScreenOverlayStore.getSnapshot()?.props as {
      onConnected: () => void;
    };
    globalLogic.hideFullScreenOverlay();
    props.onConnected();
  };
  return {
    logic,
    globalLogic,
    onRequestModeChange,
    mentionedIds,
    connectKey,
    settle: harness.settle,
  };
}

describe("Ask with OpenRouter", () => {
  it("connects a key from the agent setup, then asks in Memex's chat", async () => {
    const { logic, globalLogic, onRequestModeChange, connectKey } =
      await setup();
    await logic.openConfiguredExternalAgentChat();
    expect(logic.state.isExternalAgentConnectionGateOpen).toBe(true);

    logic.continueRequestWithOpenRouter();

    expect(logic.state.isExternalAgentConnectionGateOpen).toBe(false);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      type: "ai-provider-connection-required",
      props: { provider: "openrouter" },
    });
    expect(onRequestModeChange).not.toHaveBeenCalled();

    connectKey();

    expect(onRequestModeChange).toHaveBeenCalledExactlyOnceWith({
      nextMode: "ask",
      query: "",
    });
  });

  it("opens Memex's chat without the agent setup when a key is connected", async () => {
    const { logic, onRequestModeChange } = await setup([OPENROUTER]);

    await logic.openConfiguredExternalAgentChat();

    expect(logic.state.isExternalAgentConnectionGateOpen).toBe(false);
    expect(onRequestModeChange).toHaveBeenCalledOnce();
  });

  it("shows the agent setup when the connected key needs a new sign-in", async () => {
    const { logic, onRequestModeChange } = await setup([
      { ...OPENROUTER, status: "reauthentication_required" },
    ]);

    await logic.openConfiguredExternalAgentChat();

    expect(logic.state.isExternalAgentConnectionGateOpen).toBe(true);
    expect(onRequestModeChange).not.toHaveBeenCalled();
  });

  it("adds the items of Add to AI to Memex's chat", async () => {
    const { logic, globalLogic, onRequestModeChange, mentionedIds, settle } =
      await setup([OPENROUTER]);
    const contentId = fixtureResults[0]!.id;
    await logic.addSearchResultToAi(contentId);
    expect(logic.state.isExternalAgentConnectionGateOpen).toBe(true);

    logic.continueRequestWithOpenRouter();
    await settle();

    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
    expect(mentionedIds).toEqual([contentId]);
    expect(onRequestModeChange).not.toHaveBeenCalled();
  });
});
