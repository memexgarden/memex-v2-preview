// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import type { ExternalAgentLaunchPreference } from "@app/common/features/users/types";
import { defaultSettings } from "@/features/settings/ui/test-settings-global-plugin";
import type { SearchLogicProps } from "./search-logic-types";
import { deferred, fixtureResults, startDashboard } from "./test-search-logic";

const OPENROUTER: AiProviderConnectionSummary = {
  id: "openrouter-connection",
  provider: "openrouter",
  authMode: "api_key",
  status: "connected",
};

const OPENROUTER_DEFAULT = {
  provider: "openrouter",
  destination: "web",
} as const;

const CLAUDE: AiProviderConnectionSummary = {
  id: "claude-connection",
  provider: "claude",
  authMode: "subscription",
  status: "connected",
};

async function setup(
  connections: AiProviderConnectionSummary[] = [],
  preference: ExternalAgentLaunchPreference | null = null,
  inputs: Partial<SearchLogicProps> = {},
) {
  const onRequestModeChange = vi.fn();
  const harness = await startDashboard({
    inputs: { onRequestModeChange, ...inputs },
    pages: [{ results: fixtureResults }],
  });
  const { logic, globalLogic } = harness;
  const settings = defaultSettings();
  settings.aiChat.config.aiProviderConnections = connections;
  settings.aiChat.config.externalAgentLaunchPreference = preference;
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

  it.each([
    ["the only connected provider", [OPENROUTER], null],
    ["the default in the settings", [CLAUDE, OPENROUTER], OPENROUTER_DEFAULT],
  ])(
    "adds items to Memex's chat without the agent setup when OpenRouter is %s",
    async (_case, connections, preference) => {
      const { logic, globalLogic, mentionedIds, settle } = await setup(
        connections,
        preference,
      );
      const contentId = fixtureResults[0]!.id;

      await logic.addSearchResultToAi(contentId);
      await settle();

      expect(logic.state.isExternalAgentConnectionGateOpen).toBe(false);
      expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
      expect(mentionedIds).toEqual([contentId]);
    },
  );

  it("sends Add to AI to the agent that the settings name", async () => {
    const { logic, mentionedIds } = await setup([OPENROUTER, CLAUDE], {
      provider: "claude",
      destination: "web",
    });

    await logic.addSearchResultToAi(fixtureResults[0]!.id);

    // Claude still needs its Memex connector, so its own setup step opens.
    expect(logic.state.externalAgentConnectionGateProvider).toBe("claude");
    expect(mentionedIds).toEqual([]);
  });

  it("asks only for the key when OpenRouter is the default without one", async () => {
    const { logic, globalLogic, mentionedIds, connectKey, settle } =
      await setup([CLAUDE], OPENROUTER_DEFAULT);
    const contentId = fixtureResults[0]!.id;

    await logic.addSearchResultToAi(contentId);

    expect(logic.state.isExternalAgentConnectionGateOpen).toBe(false);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      props: { provider: "openrouter" },
    });

    connectKey();
    await settle();

    expect(mentionedIds).toEqual([contentId]);
  });

  it("adds a note's item to Memex's chat where the search has no Ask mode", async () => {
    const { logic, mentionedIds, settle } = await setup(
      [CLAUDE, OPENROUTER],
      OPENROUTER_DEFAULT,
      { displayContext: "sidebar", onRequestModeChange: undefined },
    );
    const contentId = fixtureResults[0]!.id;

    await logic.addSearchResultToAi(contentId);
    await settle();

    expect(logic.state.isExternalAgentConnectionGateOpen).toBe(false);
    expect(mentionedIds).toEqual([contentId]);
  });

  it("finishes adding the search to the host chat after the search closes", async () => {
    const hostCheck = deferred();
    let holdHostCheck = false;
    const harness = await startDashboard({
      answers: {
        "chatgptComposer.hasHostConnection": () =>
          holdHostCheck ? hostCheck.promise.then(() => true) : true,
      },
      pages: [{ results: fixtureResults }],
    });
    const initCalls = harness.callsTo(
      "chatgptComposer",
      "hasHostConnection",
    ).length;
    holdHostCheck = true;

    const ask = harness.logic.openConfiguredExternalAgentChat();
    await vi.waitFor(() =>
      expect(
        harness.callsTo("chatgptComposer", "hasHostConnection"),
      ).toHaveLength(initCalls + 1),
    );
    await harness.logic.cleanup();
    hostCheck.resolve();

    await ask;
    expect(harness.callsTo("chatgptComposer", "addReference")).toHaveLength(1);
  });
});
