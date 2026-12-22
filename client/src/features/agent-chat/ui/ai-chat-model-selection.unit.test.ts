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

    expect(logic.getSelectedModelIdFor(src)).toBe(PROVIDER_MODEL_ID);
    expect(logic.getSelectedChatModelIdFor(src)).toBe(PROVIDER_MODEL_ID);
    expect(logic.getSendModelErrorFor(src)).toBeNull();
    expect(logic.isChatModelLoadingFor(src)).toBe(false);
    expect(logic.getSelectedModelPickerValueFor(src)).toMatchInlineSnapshot(
      `"provider-runtime:codex:gpt-6.1-terra"`,
    );
    expect(logic.getSelectedModelSelectionFor(src)).toMatchInlineSnapshot(`
      {
        "fundingSource": "byok",
        "kind": "custom",
        "modelId": "gpt-6.1-terra",
      }
    `);
    expect(logic.getSelectedThinkingLevelFor(src)).toMatchInlineSnapshot(
      `"auto"`,
    );
    expect(logic.getSelectedModelsFor(src)).toMatchInlineSnapshot(`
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
    expect(logic.getSelectedModelSectionsFor(src)).toMatchInlineSnapshot(`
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
    expect(logic.getModelPickerProvidersFor(src)).toMatchInlineSnapshot(`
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
    expect(logic.getModelPickerModelsFor(src)).toMatchInlineSnapshot(`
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
    expect(logic.getHasValidOpenRouterApiKeyFor(src)).toBe(false);
    expect(
      logic.getShouldDisplayInsufficientCreditsMessageFor(src),
    ).toMatchInlineSnapshot(`false`);
  });

  it("keeps the model that a provider thread used", async () => {
    const { logic, viewSource } = await setup();
    const src = viewSource({
      threadRuntime: "provider",
      providerRuntimeConnectionId: PROVIDER_CONNECTION_ID,
      providerRuntimeModelId: "gpt-6.1-terra-mini",
    });

    expect(logic.getSelectedModelIdFor(src)).toBe("gpt-6.1-terra-mini");
    expect(logic.getSelectedChatModelIdFor(src)).toBe("gpt-6.1-terra-mini");
    expect(logic.getSelectedModelPickerValueFor(src)).toMatchInlineSnapshot(
      `"provider-runtime:codex:gpt-6.1-terra-mini"`,
    );
  });

  it("asks for a provider when no provider or OpenRouter key is set up", async () => {
    const { logic, viewSource } = await setup();
    const src = viewSource({}, SETTINGS_CONFIG.aiChat);

    expect(logic.getSelectedModelIdFor(src)).toMatchInlineSnapshot(`null`);
    expect(logic.getSendModelErrorFor(src)?.message).toMatchInlineSnapshot(
      `"Connect an AI provider or OpenRouter before sending a message."`,
    );
    expect(logic.isChatModelLoadingFor(src)).toMatchInlineSnapshot(`true`);
    expect(logic.getOpenRouterApiKeyStatusFor(src)).toMatchInlineSnapshot(
      `null`,
    );
    expect(logic.getHasValidOpenRouterApiKeyFor(src)).toBe(false);
    expect(
      logic.getShouldDisplayInsufficientCreditsMessageFor(src),
    ).toMatchInlineSnapshot(`false`);
    expect(
      logic.getShouldOfferUpgradeForInsufficientCreditsFor(src),
    ).toMatchInlineSnapshot(`true`);
    expect(
      logic.getInsufficientCreditsDisplayMessageFor(src),
    ).toMatchInlineSnapshot(
      `"Connect your own AI provider or start a Memex subscription to use AI chat."`,
    );
    expect(logic.getModelPickerProvidersFor(src)).toMatchInlineSnapshot(`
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

    expect(logic.getFavoriteModelIdsFor(stored)).toMatchInlineSnapshot(`[]`);
    expect(logic.getSelectedSpeedFor(stored)).toMatchInlineSnapshot(
      `"standard"`,
    );
    expect(logic.getIncludeWebResultsFor(stored)).toMatchInlineSnapshot(`true`);
    expect(logic.getFavoriteModelIdsFor(pending)).toEqual([
      "codex:gpt-6.1-terra",
    ]);
    expect(logic.getSelectedSpeedFor(pending)).toBe("fast");
    expect(logic.getIncludeWebResultsFor(pending)).toBe(false);
  });

  it("filters the OpenRouter catalog by the search query", async () => {
    const { logic, viewSource } = await setup();
    const ids = (overrides: Partial<AIChatState>) =>
      logic
        .getFilteredAvailableModelsFor(
          viewSource({ availableModels: OPENROUTER_MODELS, ...overrides }),
        )
        .map((model) => model.id);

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

  it("lists the OpenRouter catalog models that can call tools", async () => {
    const { logic, viewSource } = await setup();
    const src = viewSource({ availableModels: OPENROUTER_MODELS });

    expect(logic.getModelPickerModelsFor(src)).toMatchInlineSnapshot(`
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
