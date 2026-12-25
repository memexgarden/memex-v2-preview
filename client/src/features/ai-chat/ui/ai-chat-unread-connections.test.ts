import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { ProviderConnectionGateLogic } from "./provider-connection-gate/provider-connection-gate-logic";
import { getModelListErrorFor } from "../utils/ai-chat-model-access";
import { createProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import { getSelectedModelSourceFor } from "../utils/ai-chat-model-source";
import { setupChatAccounts } from "./test-fixtures/ai-chat-accounts-app";
import { PROVIDER_CONNECTION } from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";

const KEY = "key-of-this-test";
const OPENROUTER_CONNECTION = {
  ...PROVIDER_CONNECTION,
  id: "openrouter-connection",
  provider: "openrouter",
  authMode: "api_key",
};

/**
 * Ask of an account without an AI connection. The server stores the OpenRouter
 * key, and the list of connections works only while `isOnline`.
 */
async function openAskWithoutConnection() {
  const app = await setupChatAccounts();
  const network = { isOnline: true };
  const { aiRuntime } = app.services;
  const { listConnections, listConnectionsEffect } = aiRuntime!;
  const failOffline = () => {
    if (!network.isOnline) throw new TypeError("Failed to fetch");
  };
  aiRuntime!.listConnections = async (...args) => {
    failOffline();
    return listConnections.apply(aiRuntime, args);
  };
  aiRuntime!.listConnectionsEffect = (...args) =>
    Effect.try({ try: failOffline, catch: (error) => error }).pipe(
      Effect.andThen(listConnectionsEffect.apply(aiRuntime, args)),
    ) as ReturnType<typeof listConnectionsEffect>;
  app.server.answers.connections = { connections: [] };
  await app.bgModules.settings.updateSettings(structuredClone(SETTINGS_CONFIG));
  const savedKeys: unknown[] = [];
  app.cloud.setMockResponse("manage-openrouter-key", (async (input: {
    openRouterApiKey: string;
  }) => {
    savedKeys.push(input.openRouterApiKey);
    app.server.answers.connections = { connections: [OPENROUTER_CONNECTION] };
    app.server.answers.selection = {
      selection: { connection: OPENROUTER_CONNECTION, modelId: null },
    };
    const settings = await app.storage.user.getCurrentUserSettings(
      app.firstUser.id,
    );
    settings!.aiChat.config.openRouterApiKeyStatus = {
      valid: true,
      maskedKey: "sk-or-…test",
    };
    return { settings };
  }) as never);
  const logic = await app.openChat();
  const { settings } = app.globalLogic.plugins;
  await settings.refreshDeferredSettings();
  const source = () =>
    logic.getViewSource({
      state: logic.state,
      storedAiChatSettings: settings.state.settings?.aiChat,
      userEntitlements: app.globalLogic.state.user?.entitlements,
    });
  return {
    ...app,
    logic,
    network,
    savedKeys,
    modelListError: () => getModelListErrorFor(source()),
    modelSource: () => getSelectedModelSourceFor(source()),
  };
}

type Ask = Awaited<ReturnType<typeof openAskWithoutConnection>>;

const SAVES: [string, (ask: Ask) => Promise<void>][] = [
  [
    "the setup dialog",
    async ({ logic, bgModules, globalLogic, uiServices }) => {
      const gate = new ProviderConnectionGateLogic({
        bgModules,
        globalLogic,
        services: uiServices,
        initialInputs: {
          defaultProvider: "openrouter",
          onConnected: logic.modelSelection.connectModelAccess,
        },
      });
      await gate.initialize();
      onTestFinished(() => gate.cleanup());
      gate.setApiKeyDraft("openrouter", KEY);
      await gate.connectApiKey("openrouter");
      expect(gate.state).toMatchObject({
        connectionState: "success",
        error: null,
      });
    },
  ],
  [
    "the model picker",
    async ({ logic }) => {
      logic.modelSelection.setOpenRouterKeyDraft(KEY);
      await logic.modelSelection.saveOpenRouterKeyAndLoadModels();
      expect(logic.state).toMatchObject({
        openRouterKeyMutationResult: "saved",
        openRouterKeySaveError: null,
      });
    },
  ],
];

it.each(SAVES)(
  "ends the save of a key in %s when only its connection cannot be read, and reads it later",
  async (_, save) => {
    const ask = await openAskWithoutConnection();
    ask.network.isOnline = false;

    await save(ask);

    expect(ask.savedKeys).toEqual([KEY]);
    expect(ask.modelSource()).toBeNull();
    expect(ask.modelListError()).toBe(
      "Your OpenRouter key is saved, but Memex could not load its connection. Close this list and open it again.",
    );

    ask.network.isOnline = true;
    await ask.logic.modelSelection.setModelPickerOpen(true);

    expect(ask.modelSource()).toEqual({
      type: "provider_runtime",
      connectionId: OPENROUTER_CONNECTION.id,
    });
    expect(ask.modelListError()).toBeNull();
  },
  30_000,
);

it.each([
  [
    "the OpenRouter connection expired",
    [{ ...OPENROUTER_CONNECTION, status: "reauthentication_required" }],
    null,
    "Connect an AI provider or OpenRouter before sending a message.",
  ],
  [
    "the chosen Claude account is not connected",
    [OPENROUTER_CONNECTION],
    createProviderRuntimeModelSelectionValue("claude", "claude-opus-5"),
    "The account for the selected model is no longer connected. Reconnect it or choose another model.",
  ],
])(
  "does not blame the connection of a saved key when %s",
  async (_, connections, selectedModelId, message) => {
    const ask = await openAskWithoutConnection();
    ask.logic.modelSelection.setOpenRouterKeyDraft(KEY);
    await ask.logic.modelSelection.saveOpenRouterKeyAndLoadModels();
    const { settings } = ask.globalLogic.plugins.settings.state;
    await ask.bgModules.settings.updateSettings({
      ...settings!,
      aiChat: {
        ...settings!.aiChat,
        config: { ...settings!.aiChat.config, selectedModelId },
      },
    });
    ask.server.answers.connections = { connections };
    await ask.globalLogic.plugins.settings.loadSettings();

    await ask.logic.modelSelection.setModelPickerOpen(true);

    expect(ask.modelSource()).toBeNull();
    expect(ask.modelListError()).toBe(message);
  },
  30_000,
);
