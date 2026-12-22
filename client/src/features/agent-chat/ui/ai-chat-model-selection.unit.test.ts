// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { AIChatState } from "./ai-chat-logic-types";
import {
  PROVIDER_CONNECTION_ID,
  PROVIDER_MODEL_ID,
} from "./test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";
import {
  getSendModelErrorFor,
  getSelectedModelIdFor,
  getSelectedChatModelIdFor,
} from "../utils/ai-chat-model-source";
import {
  getSelectedThinkingLevelFor,
  isChatModelLoadingFor,
  getSelectedModelPickerValueFor,
  getSelectedModelSectionsFor,
  getSelectedModelsFor,
  getFilteredAvailableModelsFor,
  getFavoriteModelIdsFor,
  getSelectedSpeedFor,
  getIncludeWebResultsFor,
  getModelPickerProvidersFor,
  getModelPickerModelsFor,
} from "../utils/ai-chat-model-picker";
import {
  getOpenRouterApiKeyStatusFor,
  getHasValidOpenRouterApiKeyFor,
  getInsufficientCreditsDisplayMessageFor,
  getShouldDisplayInsufficientCreditsMessageFor,
  getShouldOfferUpgradeForInsufficientCreditsFor,
  getSelectedModelSelectionFor,
} from "../utils/ai-chat-model-access";

const OPENROUTER_MODELS: OpenRouterModelSummary[] = [
  {
    id: "anthropic/claude-sonnet-4.5",
    name: "Anthropic: Claude Sonnet 4.5",
    inputPricePerMillion: 3,
    outputPricePerMillion: 15,
    supportsTools: true,
  },
  {
    id: "deepseek/deepseek-chat-v3.1:free",
    name: "DeepSeek: DeepSeek V3.1 (free)",
    inputPricePerMillion: 0,
    outputPricePerMillion: 0,
    supportsTools: true,
  },
  {
    id: "mistralai/mistral-small-3.2-24b-instruct",
    name: "Mistral: Mistral Small 3.2 24B",
    inputPricePerMillion: 0.05,
    outputPricePerMillion: 0.1,
    supportsTools: false,
  },
];

async function setup() {
  const test = await setupChatStreamLifecycleTest();
  onTestFinished(test.dispose);
  const { logic, globalLogic } = test;
  const viewSource = (
    overrides: Partial<AIChatState> = {},
    storedAiChatSettings = globalLogic.plugins.settings.state.settings?.aiChat,
  ) =>
    logic.getViewSource({
      state: { ...logic.state, ...overrides },
      storedAiChatSettings,
      userEntitlements: globalLogic.state.user?.entitlements,
    });
  return { logic, viewSource };
}

describe("AIChatLogic model selection", () => {
  it("selects the model of the connected provider account", async () => {
    const { logic, viewSource } = await setup();
    const src = viewSource();

    expect(getSelectedModelIdFor(src)).toBe(PROVIDER_MODEL_ID);
    expect(getSelectedChatModelIdFor(src)).toBe(PROVIDER_MODEL_ID);
    expect(getSendModelErrorFor(src)).toBeNull();
    expect(isChatModelLoadingFor(src)).toBe(false);
    expect(getSelectedModelPickerValueFor(src)).toMatchInlineSnapshot(
      `"provider-runtime:codex:gpt-6.1-terra"`,
    );
    expect(getSelectedModelSelectionFor(src)).toMatchInlineSnapshot(`
      {
        "fundingSource": "byok",
        "kind": "custom",
        "modelId": "gpt-6.1-terra",
      }
    `);
    expect(getSelectedThinkingLevelFor(src)).toMatchInlineSnapshot(`"auto"`);
    expect(getSelectedModelsFor(src)).toMatchInlineSnapshot(`
      [
        {
          "contextWindowTokens": undefined,
          "id": "provider-runtime:codex:gpt-6.1-terra",
          "name": "gpt-6.1-terra",
          "provider": "openai",
          "supportsFastMode": false,
          "supportsThinking": true,
          "thinkingLevels": undefined,
        },
      ]
    `);
    expect(getSelectedModelSectionsFor(src)).toMatchInlineSnapshot(`
      [
        {
          "connectionProvider": "openai",
          "id": "provider-codex",
          "models": [
            {
              "contextWindowTokens": undefined,
              "id": "provider-runtime:codex:gpt-6.1-terra",
              "name": "gpt-6.1-terra",
              "provider": "openai",
              "supportsFastMode": false,
              "supportsThinking": true,
              "thinkingLevels": undefined,
            },
          ],
          "provider": "codex",
          "showModelProviderIcons": false,
          "title": "Subscription",
        },
      ]
    `);
    expect(getModelPickerProvidersFor(src)).toMatchInlineSnapshot(`
      [
        {
          "id": "codex",
          "label": "ChatGPT",
          "modelProvider": "openai",
          "warning": null,
        },
        {
          "id": "openrouter",
          "label": "OpenRouter",
          "modelProvider": "openrouter",
          "warning": null,
        },
      ]
    `);
    expect(getModelPickerModelsFor(src)).toMatchInlineSnapshot(`
      {
        "codex": [
          {
            "contextWindowTokens": undefined,
            "id": "provider-runtime:codex:gpt-6.1-terra",
            "name": "gpt-6.1-terra",
            "provider": "openai",
            "supportsFastMode": false,
            "supportsThinking": true,
            "thinkingLevels": undefined,
          },
        ],
        "openrouter": [],
      }
    `);
    expect(getHasValidOpenRouterApiKeyFor(src)).toBe(false);
    expect(
      getShouldDisplayInsufficientCreditsMessageFor(src),
    ).toMatchInlineSnapshot(`false`);
  });

  it("keeps the model that a provider thread used", async () => {
    const { logic, viewSource } = await setup();
    const src = viewSource({
      threadRuntime: "provider",
      providerRuntimeConnectionId: PROVIDER_CONNECTION_ID,
      providerRuntimeModelId: "gpt-6.1-terra-mini",
    });

    expect(getSelectedModelIdFor(src)).toBe("gpt-6.1-terra-mini");
    expect(getSelectedChatModelIdFor(src)).toBe("gpt-6.1-terra-mini");
    expect(getSelectedModelPickerValueFor(src)).toMatchInlineSnapshot(
      `"provider-runtime:codex:gpt-6.1-terra-mini"`,
    );
  });

  it("asks for a provider when no provider or OpenRouter key is set up", async () => {
    const { logic, viewSource } = await setup();
    const src = viewSource({}, SETTINGS_CONFIG.aiChat);

    expect(getSelectedModelIdFor(src)).toMatchInlineSnapshot(`null`);
    expect(getSendModelErrorFor(src)?.message).toMatchInlineSnapshot(
      `"Connect an AI provider or OpenRouter before sending a message."`,
    );
    expect(isChatModelLoadingFor(src)).toMatchInlineSnapshot(`true`);
    expect(getOpenRouterApiKeyStatusFor(src)).toMatchInlineSnapshot(`null`);
    expect(getHasValidOpenRouterApiKeyFor(src)).toBe(false);
    expect(
      getShouldDisplayInsufficientCreditsMessageFor(src),
    ).toMatchInlineSnapshot(`false`);
    expect(
      getShouldOfferUpgradeForInsufficientCreditsFor(src),
    ).toMatchInlineSnapshot(`true`);
    expect(getInsufficientCreditsDisplayMessageFor(src)).toMatchInlineSnapshot(
      `"Connect your own AI provider or start a Memex subscription to use AI chat."`,
    );
    expect(getModelPickerProvidersFor(src)).toMatchInlineSnapshot(`
      [
        {
          "id": "codex",
          "label": "ChatGPT",
          "modelProvider": "openai",
          "warning": null,
        },
        {
          "id": "openrouter",
          "label": "OpenRouter",
          "modelProvider": "openrouter",
          "warning": null,
        },
      ]
    `);
  });

  it("shows unsaved preference changes before the settings save", async () => {
    const { logic, viewSource } = await setup();
    const stored = viewSource();
    const pending = viewSource({
      favoriteModelIdsOverride: ["codex:gpt-6.1-terra"],
      selectedSpeedOverride: "fast",
      includeWebResultsOverride: false,
    });

    expect(getFavoriteModelIdsFor(stored)).toMatchInlineSnapshot(`[]`);
    expect(getSelectedSpeedFor(stored)).toMatchInlineSnapshot(`"standard"`);
    expect(getIncludeWebResultsFor(stored)).toMatchInlineSnapshot(`true`);
    expect(getFavoriteModelIdsFor(pending)).toEqual(["codex:gpt-6.1-terra"]);
    expect(getSelectedSpeedFor(pending)).toBe("fast");
    expect(getIncludeWebResultsFor(pending)).toBe(false);
  });

  it("filters the OpenRouter catalog by the search query", async () => {
    const { logic, viewSource } = await setup();
    const ids = (overrides: Partial<AIChatState>) =>
      getFilteredAvailableModelsFor(
        viewSource({ availableModels: OPENROUTER_MODELS, ...overrides }),
      ).map((model) => model.id);

    expect(ids({ modelSearchQuery: "" })).toEqual(
      OPENROUTER_MODELS.map((model) => model.id),
    );
    expect(ids({ modelSearchQuery: "deepseek free" })).toEqual([
      "deepseek/deepseek-chat-v3.1:free",
    ]);
    expect(ids({ modelSearchQuery: "mistral 3.2" })).toEqual([
      "mistralai/mistral-small-3.2-24b-instruct",
    ]);
  });

  it("changes the Logic state through the model selection group", async () => {
    const { logic } = await setup();

    logic.modelSelection.setModelSearchQuery("deepseek free");
    logic.modelSelection.setShowOnlyFreeModels(true);
    logic.modelSelection.setOpenRouterKeyDraft("sk-or-draft");

    expect({
      modelSearchQuery: logic.state.modelSearchQuery,
      showOnlyFreeModels: logic.state.showOnlyFreeModels,
      openRouterKeyDraft: logic.state.openRouterKeyDraft,
    }).toEqual({
      modelSearchQuery: "deepseek free",
      showOnlyFreeModels: true,
      openRouterKeyDraft: "sk-or-draft",
    });
  });

  it("lists the OpenRouter catalog models that can call tools", async () => {
    const { logic, viewSource } = await setup();
    const src = viewSource({ availableModels: OPENROUTER_MODELS });

    expect(getModelPickerModelsFor(src)).toMatchInlineSnapshot(`
      {
        "codex": [
          {
            "contextWindowTokens": undefined,
            "id": "provider-runtime:codex:gpt-6.1-terra",
            "name": "gpt-6.1-terra",
            "provider": "openai",
            "supportsFastMode": false,
            "supportsThinking": true,
            "thinkingLevels": undefined,
          },
        ],
        "openrouter": [
          {
            "contextWindowTokens": undefined,
            "id": "provider-runtime:openrouter:anthropic%2Fclaude-sonnet-4.5",
            "inputPricePerMillion": 3,
            "name": "Anthropic: Claude Sonnet 4.5",
            "outputPricePerMillion": 15,
            "provider": "openrouter",
            "supportsFastMode": false,
            "supportsThinking": undefined,
            "thinkingLevels": undefined,
          },
          {
            "contextWindowTokens": undefined,
            "id": "provider-runtime:openrouter:deepseek%2Fdeepseek-chat-v3.1%3Afree",
            "inputPricePerMillion": 0,
            "name": "DeepSeek: DeepSeek V3.1 (free)",
            "outputPricePerMillion": 0,
            "provider": "openrouter",
            "supportsFastMode": false,
            "supportsThinking": undefined,
            "thinkingLevels": undefined,
          },
        ],
      }
    `);
  });
});
