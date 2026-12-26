import { AGENT_CHAT_DEFAULT_MODEL_ID } from "@app/common/features/ai-chat/types";
import { expect, it, onTestFinished } from "vitest";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { ProviderConnectionGateLogic } from "./provider-connection-gate/provider-connection-gate-logic";
import { getModelListErrorFor } from "../utils/ai-chat-model-access";
import { createProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import { getSelectedModelSourceFor } from "../utils/ai-chat-model-source";
import { setupChatAccounts } from "./test-fixtures/ai-chat-accounts-app";
import {
  connectOpenRouterKeys,
  runOnProviderRuntime,
} from "./test-fixtures/ai-chat-provider-run";
import { FAKE_OPENROUTER_KEY as KEY } from "../../../../../testing/e2e/fake-openrouter/key";

runOnProviderRuntime();

/**
 * Ask of an account without an AI connection. The server stores the OpenRouter
 * key, and the provider runtime answers only while `network.isOnline`.
 */
async function openAskWithoutConnection() {
  const app = await setupChatAccounts();
  const network = connectOpenRouterKeys(app);
  await app.sql.query(
    "insert into public.openrouter_models(id,provider,name,supports_tools) values ($1,'deepseek','DeepSeek V4 Flash',true) on conflict (id) do nothing",
    [AGENT_CHAT_DEFAULT_MODEL_ID],
  );
  await app.bgModules.settings.updateSettings(structuredClone(SETTINGS_CONFIG));
  const logic = await app.openChat();
  const { settings } = app.globalLogic.plugins;
  await settings.refreshDeferredSettings();
  const source = () =>
    logic.getViewSource({
      state: logic.state,
      storedAiChatSettings: settings.state.settings?.aiChat,
      userEntitlements: app.globalLogic.state.user?.entitlements,
    });
  const readRows = async (sql: string) =>
    (await app.sql.query(sql, [app.first.user.id])).rows;
  return {
    ...app,
    logic,
    network,
    savedKeys: () =>
      readRows(
        "select status from public.model_provider_credentials where user_id = $1 and provider = 'openrouter'",
      ),
    connections: () =>
      readRows(
        "select id, status from public.ai_runtime_connections where user_id = $1 and provider = 'openrouter'",
      ) as Promise<{ id: string; status: string }[]>,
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

    expect(await ask.savedKeys()).toEqual([{ status: "valid" }]);
    expect(ask.modelSource()).toBeNull();
    expect(ask.modelListError()).toBe(
      "Your OpenRouter key is saved, but Memex could not load its connection. Close this list and open it again.",
    );

    ask.network.isOnline = true;
    await ask.logic.modelSelection.setModelPickerOpen(true);

    const [connection] = await ask.connections();
    expect(connection.status).toBe("connected");
    expect(ask.modelSource()).toEqual({
      type: "provider_runtime",
      connectionId: connection.id,
    });
    expect(ask.modelListError()).toBeNull();
  },
  30_000,
);

it.each([
  [
    "the OpenRouter connection expired",
    "reauthentication_required",
    null,
    "Connect an AI provider subscription or API key before using this feature",
  ],
  [
    "the chosen Claude account is not connected",
    "connected",
    createProviderRuntimeModelSelectionValue("claude", "claude-opus-5"),
    "The account for the selected model is no longer connected. Reconnect it or choose another model.",
  ],
])(
  "does not blame the connection of a saved key when %s",
  async (_, connectionStatus, selectedModelId, message) => {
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
    await ask.sql.query(
      "update public.ai_runtime_connections set status = $2 where user_id = $1 and provider = 'openrouter'",
      [ask.first.user.id, connectionStatus],
    );
    await ask.globalLogic.plugins.settings.loadSettings();

    await ask.logic.modelSelection.setModelPickerOpen(true);

    expect(ask.modelSource()).toBeNull();
    expect(ask.modelListError()).toBe(message);
  },
  30_000,
);
