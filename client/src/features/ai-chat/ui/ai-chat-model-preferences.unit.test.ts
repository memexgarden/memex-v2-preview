// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/types";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import type { AIChatState } from "./ai-chat-logic-types";
import {
  PROVIDER_CONNECTION_ID,
  PROVIDER_MODEL,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const MINI_MODEL: AiRuntimeModel = {
  id: "gpt-6.1-terra-mini",
  name: "gpt-6.1-terra-mini",
  provider: "codex",
  isDefault: false,
  supportsThinking: false,
};

const TERRA_VALUE = "provider-runtime:codex:gpt-6.1-terra";
const MINI_VALUE = "provider-runtime:codex:gpt-6.1-terra-mini";

async function setup() {
  let saveGate = Promise.resolve();
  const settingsUpdate: { error: Error | null } = { error: null };
  const test = await setupChatStreamLifecycleTest({
    settingsUpdate,
    beforeSettingsUpdate: () => saveGate,
    listConnectionModels: async () => [PROVIDER_MODEL, MINI_MODEL],
    refreshConnectionModels: async () => [PROVIDER_MODEL, MINI_MODEL],
  });
  onTestFinished(test.dispose);
  const config = () => test.logic.aiChatSettings.config;
  const holdSaves = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    saveGate = promise;
    return resolve;
  };
  return { ...test, settingsUpdate, config, holdSaves };
}

function selectionState(state: Readonly<AIChatState>) {
  return {
    source: state.selectedModelSource,
    connectionId: state.providerRuntimeConnectionId,
    modelId: state.providerRuntimeModelId,
    openRouterModelId: state.openRouterRuntimeModelId,
    error: state.modelPreferenceError,
    accessSetupOpen: state.isModelAccessSetupOpen,
    pendingAccessSelection: state.pendingModelAccessSelectionId,
  };
}

describe("AIChatLogic model preferences", () => {
  it("stars and unstars a favourite model", async () => {
    const { logic, config } = await setup();

    await logic.modelSelection.toggleFavoriteModel(MINI_VALUE);
    expect(config().favoriteModelIds).toEqual([MINI_VALUE]);
    expect(logic.state.favoriteModelIdsOverride).toBeUndefined();

    await logic.modelSelection.toggleFavoriteModel(MINI_VALUE);
    expect(config().favoriteModelIds).toEqual([]);
    expect(logic.state.modelPreferenceError).toBeNull();
  });

  it("saves the speed, the web results choice and the thinking level", async () => {
    const { logic, config } = await setup();

    await logic.modelSelection.setSelectedSpeed("fast");
    await logic.modelSelection.toggleIncludeWebResults();
    await logic.modelSelection.setSelectedThinkingLevel("high");

    expect({
      selectedSpeed: config().selectedSpeed,
      includeWebResults: config().includeWebResults,
      selectedThinkingLevel: config().selectedThinkingLevel,
      chatThinkingLevel: config().default_thinking_levels.chat,
    }).toMatchInlineSnapshot(`
      {
        "chatThinkingLevel": "high",
        "includeWebResults": false,
        "selectedSpeed": "fast",
        "selectedThinkingLevel": "high",
      }
    `);
  });

  it("restores a preference and shows an error when the save fails", async () => {
    const { logic, config, settingsUpdate, capturedErrors } = await setup();
    settingsUpdate.error = new Error("Settings are offline");

    await logic.modelSelection.setSelectedSpeed("fast");

    expect(config().selectedSpeed).toMatchInlineSnapshot(`null`);
    expect(logic.state.selectedSpeedOverride).toBeUndefined();
    expect(logic.state.modelPreferenceError).toMatchInlineSnapshot(
      `"Could not save the speed"`,
    );
    expect(
      capturedErrors.map((event) =>
        event.type === "captureError" ? event.options?.context : event.type,
      ),
    ).toMatchInlineSnapshot(`
      [
        "agent-chat-model-speed-update-failed",
      ]
    `);
  });

  it("selects another model of the connected provider account", async () => {
    const { logic, config } = await setup();
    await logic.modelSelection.refreshSelectedModelMetadata("codex");

    await logic.modelSelection.selectModel(MINI_VALUE);

    expect(selectionState(logic.state)).toMatchInlineSnapshot(`
      {
        "accessSetupOpen": false,
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "error": null,
        "modelId": "gpt-6.1-terra-mini",
        "openRouterModelId": undefined,
        "pendingAccessSelection": null,
        "source": {
          "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
          "type": "provider_runtime",
        },
      }
    `);
    expect({
      selectedModelId: config().selectedModelId,
      selectedModelSource: config().selectedModelSource,
      connection: {
        selectedModelId:
          config().providerRuntime.connections[PROVIDER_CONNECTION_ID]
            ?.selectedModelId,
        modelIds: config().providerRuntime.connections[
          PROVIDER_CONNECTION_ID
        ]?.availableModels.map((model) => model.id),
      },
    }).toMatchInlineSnapshot(`
      {
        "connection": {
          "modelIds": [
            "gpt-6.1-terra",
            "gpt-6.1-terra-mini",
          ],
          "selectedModelId": null,
        },
        "selectedModelId": "provider-runtime:codex:gpt-6.1-terra-mini",
        "selectedModelSource": null,
      }
    `);
  });

  it("keeps a new model choice when the next preference waits for its save", async () => {
    const { logic, config, holdSaves } = await setup();
    const releaseSaves = holdSaves();

    const modelSave = logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);
    const speedSave = logic.modelSelection.setSelectedSpeed("fast");
    releaseSaves();
    await Promise.all([modelSave, speedSave]);

    expect(config().selectedModelSource).toEqual({ type: "openrouter" });
    expect(config().selectedSpeed).toBe("fast");
  });

  it("keeps the newer model choice when the save of the older one fails", async () => {
    const { logic, config, settingsUpdate, holdSaves } = await setup();
    await logic.modelSelection.refreshSelectedModelMetadata("codex");
    const releaseSaves = holdSaves();
    settingsUpdate.error = new Error("Settings are offline");

    const olderChoice = logic.modelSelection.selectModel(MINI_VALUE);
    const newerChoice = logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);
    releaseSaves();
    await olderChoice;
    settingsUpdate.error = null;
    await newerChoice;

    expect(config().selectedModelSource).toEqual({ type: "openrouter" });
    expect(logic.state.selectedModelSource).toEqual({ type: "openrouter" });
  });

  it("restores the selected model when its save fails", async () => {
    const { logic, settingsUpdate, capturedErrors } = await setup();
    await logic.modelSelection.refreshSelectedModelMetadata("codex");
    const before = selectionState(logic.state);
    settingsUpdate.error = new Error("Settings are offline");

    await logic.modelSelection.selectModel(MINI_VALUE);

    expect(selectionState(logic.state)).toEqual({
      ...before,
      error: "Settings are offline",
    });
    expect(
      capturedErrors.map((event) =>
        event.type === "captureError" ? event.options?.context : event.type,
      ),
    ).toMatchInlineSnapshot(`
      [
        "agent-chat-model-selection-failed",
      ]
    `);
  });

  it("shows an error for a model value that it cannot read", async () => {
    const { logic } = await setup();

    await logic.modelSelection.selectModel("not-a-model");

    expect(selectionState(logic.state)).toMatchInlineSnapshot(`
      {
        "accessSetupOpen": false,
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "error": "Select a model available to one of your connected accounts.",
        "modelId": "gpt-6.1-terra",
        "openRouterModelId": undefined,
        "pendingAccessSelection": null,
        "source": undefined,
      }
    `);
  });

  it("opens the model access setup for a provider that is not connected", async () => {
    const { logic } = await setup();
    const value = "provider-runtime:claude:claude-opus-5";

    await logic.modelSelection.selectModel(value);
    expect(selectionState(logic.state)).toMatchInlineSnapshot(`
      {
        "accessSetupOpen": true,
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "error": null,
        "modelId": "gpt-6.1-terra",
        "openRouterModelId": undefined,
        "pendingAccessSelection": "provider-runtime:claude:claude-opus-5",
        "source": undefined,
      }
    `);

    logic.modelSelection.setModelAccessSetupOpen(false);
    expect(selectionState(logic.state)).toMatchInlineSnapshot(`
      {
        "accessSetupOpen": false,
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "error": null,
        "modelId": "gpt-6.1-terra",
        "openRouterModelId": undefined,
        "pendingAccessSelection": null,
        "source": undefined,
      }
    `);

    await logic.modelSelection.selectModel(value);
    await logic.modelSelection.connectModelAccess();
    expect(selectionState(logic.state)).toMatchInlineSnapshot(`
      {
        "accessSetupOpen": true,
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "error": null,
        "modelId": "gpt-6.1-terra",
        "openRouterModelId": undefined,
        "pendingAccessSelection": "provider-runtime:claude:claude-opus-5",
        "source": undefined,
      }
    `);
  });

  it("selects the automatic OpenRouter model", async () => {
    const { logic, config } = await setup();

    await logic.modelSelection.selectModel(AI_CHAT_AUTO_MODEL_ID);

    expect(selectionState(logic.state)).toMatchInlineSnapshot(`
      {
        "accessSetupOpen": false,
        "connectionId": "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36",
        "error": null,
        "modelId": "gpt-6.1-terra",
        "openRouterModelId": null,
        "pendingAccessSelection": null,
        "source": {
          "type": "openrouter",
        },
      }
    `);
    expect({
      selectedModelId: config().selectedModelId,
      selectedModelSource: config().selectedModelSource,
      chatModel: config().default_models.chat,
    }).toMatchInlineSnapshot(`
      {
        "chatModel": null,
        "selectedModelId": null,
        "selectedModelSource": {
          "type": "openrouter",
        },
      }
    `);
  });

  it("selects a favourite model by its position", async () => {
    const { logic, config } = await setup();
    await logic.modelSelection.refreshSelectedModelMetadata("codex");

    expect(logic.modelSelection.selectFavoriteModel(0)).toBe(false);

    await logic.modelSelection.toggleFavoriteModel(MINI_VALUE);
    expect(logic.modelSelection.selectFavoriteModel(0)).toBe(true);
    await expect.poll(() => config().selectedModelId).toBe(MINI_VALUE);
    expect(logic.state.providerRuntimeModelId).toBe(MINI_MODEL.id);
  });
});
