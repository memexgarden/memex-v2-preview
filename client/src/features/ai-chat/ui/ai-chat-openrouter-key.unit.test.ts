// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { AIChatState } from "./ai-chat-logic-types";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const CATALOG_MODEL: OpenRouterModelSummary = {
  id: "anthropic/claude-sonnet-4.5",
  name: "Anthropic: Claude Sonnet 4.5",
  inputPricePerMillion: 3,
  outputPricePerMillion: 15,
  supportsTools: true,
};

async function setup(
  options?: Parameters<typeof setupChatStreamLifecycleTest>[0],
) {
  const test = await setupChatStreamLifecycleTest(options);
  onTestFinished(test.dispose);
  const currentSettings = (): UserSettings => {
    const settings = test.globalLogic.plugins.settings.state.settings;
    if (!settings) throw new Error("Expected settings");
    return settings;
  };
  const errorContexts = () =>
    test.capturedErrors.map((event) =>
      event.type === "captureError" ? event.options?.context : event.type,
    );
  return { ...test, currentSettings, errorContexts };
}

function withKeyStatus(
  settings: UserSettings,
  status: { valid: boolean; maskedKey: string | null } | null,
): UserSettings {
  return {
    ...settings,
    aiChat: {
      ...settings.aiChat,
      config: { ...settings.aiChat.config, openRouterApiKeyStatus: status },
    },
  };
}

function keyState(state: Readonly<AIChatState>) {
  return {
    draft: state.openRouterKeyDraft,
    result: state.openRouterKeyMutationResult,
    optimisticStatus: state.openRouterKeyOptimisticStatus,
    saveState: state.openRouterKeySaveState,
    loadState: state.availableModelsLoadState,
    loadError: state.availableModelsLoadError,
  };
}

const settle = <T>(promise: Promise<T>) =>
  promise.then(
    () => "resolved",
    (error: unknown) =>
      `rejected: ${error instanceof Error ? error.message : String(error)}`,
  );

describe("AIChatLogic OpenRouter key", () => {
  it("asks for a key when the draft is empty", async () => {
    const { logic } = await setup();

    logic.modelSelection.setOpenRouterKeyDraft("   ");
    await logic.modelSelection.saveOpenRouterKeyAndLoadModels();

    expect(keyState(logic.state)).toMatchInlineSnapshot(`
      {
        "draft": "   ",
        "loadError": "Enter an OpenRouter API key to save a personal key.",
        "loadState": "pristine",
        "optimisticStatus": null,
        "result": null,
        "saveState": "pristine",
      }
    `);
  });

  it("saves the key and then loads the OpenRouter catalog", async () => {
    const savedKeys: string[] = [];
    const test = await setup({
      fetchOpenRouterModels: async () => [CATALOG_MODEL],
      saveOpenRouterApiKey: async (key) => {
        savedKeys.push(key);
        return withKeyStatus(test.currentSettings(), {
          valid: true,
          maskedKey: "sk-or-…test",
        });
      },
    });
    const { logic } = test;

    logic.modelSelection.setOpenRouterKeyDraft("  sk-or-test  ");
    await logic.modelSelection.saveOpenRouterKeyAndLoadModels();

    expect(savedKeys).toEqual(["sk-or-test"]);
    expect(keyState(logic.state)).toMatchInlineSnapshot(`
      {
        "draft": "",
        "loadError": null,
        "loadState": "success",
        "optimisticStatus": {
          "maskedKey": "sk-or-…test",
          "valid": true,
        },
        "result": "saved",
        "saveState": "success",
      }
    `);
    expect(logic.state.availableModels.map((model) => model.id)).toEqual([
      CATALOG_MODEL.id,
    ]);
  });

  it("shows and reports a failed key save", async () => {
    const { logic, errorContexts } = await setup({
      saveOpenRouterApiKey: async () => {
        throw new Error("The key is not valid");
      },
    });

    logic.modelSelection.setOpenRouterKeyDraft("sk-or-bad");
    const outcome = await settle(
      logic.modelSelection.saveOpenRouterKeyAndLoadModels(),
    );

    expect(outcome).toMatchInlineSnapshot(`"resolved"`);
    expect(keyState(logic.state)).toMatchInlineSnapshot(`
      {
        "draft": "",
        "loadError": "The key is not valid",
        "loadState": "error",
        "optimisticStatus": null,
        "result": null,
        "saveState": "error",
      }
    `);
    expect(errorContexts()).toMatchInlineSnapshot(`
      [
        "agent-chat-openrouter-key-save-failed",
      ]
    `);
  });

  it("removes the key", async () => {
    const test = await setup({
      removeOpenRouterApiKey: async () =>
        withKeyStatus(test.currentSettings(), null),
    });
    const { logic } = test;

    logic.modelSelection.setOpenRouterKeyDraft("sk-or-unsaved");
    await logic.modelSelection.removeOpenRouterKey();

    expect(keyState(logic.state)).toMatchInlineSnapshot(`
      {
        "draft": "",
        "loadError": null,
        "loadState": "pristine",
        "optimisticStatus": null,
        "result": "removed",
        "saveState": "success",
      }
    `);
  });

  it("shows a failed key removal", async () => {
    const { logic, errorContexts } = await setup({
      removeOpenRouterApiKey: async () => {
        throw new Error("The key server is down");
      },
    });

    const outcome = await settle(logic.modelSelection.removeOpenRouterKey());

    expect(outcome).toMatchInlineSnapshot(`"resolved"`);
    expect(keyState(logic.state)).toMatchInlineSnapshot(`
      {
        "draft": "",
        "loadError": "The key server is down",
        "loadState": "pristine",
        "optimisticStatus": null,
        "result": null,
        "saveState": "error",
      }
    `);
    expect(errorContexts()).toEqual([
      "agent-chat-openrouter-key-remove-failed",
    ]);
  });
});

describe("AIChatLogic model picker and provider reconnect", () => {
  it("loads the models when the picker opens and clears the search when it closes", async () => {
    const { logic } = await setup();

    logic.modelSelection.setModelSearchQuery("terra");
    logic.modelSelection.setShowOnlyFreeModels(true);
    await logic.modelSelection.setModelPickerOpen(true);
    expect({
      open: logic.state.isModelPickerOpen,
      query: logic.state.modelSearchQuery,
      onlyFree: logic.state.showOnlyFreeModels,
      modelsLoadState: logic.state.providerRuntimeModelsLoadState,
    }).toMatchInlineSnapshot(`
      {
        "modelsLoadState": "success",
        "onlyFree": true,
        "open": true,
        "query": "terra",
      }
    `);

    await logic.modelSelection.setModelPickerOpen(false);
    expect({
      open: logic.state.isModelPickerOpen,
      query: logic.state.modelSearchQuery,
      onlyFree: logic.state.showOnlyFreeModels,
    }).toMatchInlineSnapshot(`
      {
        "onlyFree": false,
        "open": false,
        "query": "",
      }
    `);
  });

  it("opens the provider connection overlay and refreshes after a reconnect", async () => {
    let refreshCalls = 0;
    const { logic, globalLogic } = await setup({
      onRefreshSettings: () => {
        refreshCalls += 1;
      },
    });
    const showOverlay = vi
      .spyOn(globalLogic, "showFullScreenOverlay")
      .mockImplementation(() => undefined);

    logic.modelSelection.requestProviderReconnectFor("claude");

    expect(showOverlay).toHaveBeenCalledTimes(1);
    const [overlay, props, ...rest] = showOverlay.mock.calls[0];
    expect({ overlay, props, rest }).toMatchInlineSnapshot(`
      {
        "overlay": "ai-provider-connection-required",
        "props": {
          "mode": "connection-failed",
          "onConnected": [Function],
          "provider": "claude",
        },
        "rest": [
          "document-body",
          false,
          true,
          true,
        ],
      }
    `);

    const callsBeforeReconnect = refreshCalls;
    (props as { onConnected: () => void }).onConnected();
    await vi.waitFor(() =>
      expect(refreshCalls).toBeGreaterThan(callsBeforeReconnect),
    );

    logic.modelSelection.requestProviderReconnect();
    expect(showOverlay.mock.calls[1][1]).toMatchInlineSnapshot(`
      {
        "mode": "connection-failed",
        "onConnected": [Function],
        "provider": "codex",
      }
    `);
  });

  it("opens the model access setup for insufficient credits", async () => {
    const { logic } = await setup();

    logic.modelSelection.requestProviderForInsufficientCredits();

    expect(logic.state.isModelAccessSetupOpen).toBe(true);
  });
});
