import { describe, expect, it } from "vitest";

import { createProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import {
  getHideScrollbarsSetting,
  hydrateUserSettingsFromStorage,
  preserveSensitiveUserSettings,
  sanitizeOpenRouterApiKeyForClientSettings,
  sanitizeUserSettingsForProfileCache,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import { normalizeExternalAgentLaunchPreference } from "@app/common/features/core/utils/ai/ai-chat-settings";
import { normalizeAiProviderConnectionSummaries } from "@app/common/features/core/utils/ai/ai-provider-connection-summaries";
import {
  applyOpenRouterCredentialStatusToSettings,
  maskOpenRouterApiKey,
} from "@app/common/features/core/utils/settings/open-router-key-status";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";

const OPENROUTER_KEY = "sk-or-v1-abcdefghijk";
const MASKED_KEY = "sk-or-v1-abcde***********";
const AI_CHAT = SETTINGS_CONFIG.aiChat.id;

const hydrateAIChat = (config: Record<string, unknown>) =>
  hydrateUserSettingsFromStorage({ [AI_CHAT]: config }).aiChat.config;

/** Stores the AI chat config of hydrated settings with the given changes. */
const serializeAIChat = (config: Record<string, unknown>) => {
  const settings = hydrateUserSettingsFromStorage(null);
  return serializeUserSettingsForStorage({
    ...settings,
    aiChat: {
      ...settings.aiChat,
      config: { ...settings.aiChat.config, ...config },
    },
  } as never)[AI_CHAT];
};

describe("OpenRouter key status", () => {
  it.each([
    ["  ", null],
    [OPENROUTER_KEY, MASKED_KEY],
    [" another-provider-key ", "another-pro***********"],
  ])("masks %j", (key, masked) => {
    expect(maskOpenRouterApiKey(key)).toBe(masked);
  });

  it("mirrors the credential as one connection", () => {
    const settings = hydrateUserSettingsFromStorage({
      [AI_CHAT]: {
        openRouterApiKey: OPENROUTER_KEY,
        aiProviderConnections: [
          {
            id: "c1",
            provider: "codex",
            authMode: "subscription",
            status: "connected",
          },
        ],
      },
    });
    const others = settings.aiChat.config.aiProviderConnections.filter(
      ({ id }) => id !== "openrouter",
    );
    const apply = (credential: object) =>
      applyOpenRouterCredentialStatusToSettings(settings, {
        configured: true,
        valid: false,
        keyHint: "hint",
        validatedAt: null,
        invalidatedAt: null,
        errorMessage: null,
        ...credential,
      } as never).aiChat.config;

    const valid = apply({
      valid: true,
      validatedAt: "2026-01-01T00:00:00.000Z",
      invalidatedAt: "not a date",
    });
    expect(valid.openRouterApiKeyStatus).toEqual({
      valid: true,
      maskedKey: "hint",
      validatedAt: Date.parse("2026-01-01T00:00:00.000Z"),
    });
    expect(valid.aiProviderConnections).toEqual([
      ...others,
      {
        id: "openrouter",
        provider: "openrouter",
        authMode: "api_key",
        status: "connected",
      },
    ]);
    expect(
      apply({ errorMessage: "Bad key" }).aiProviderConnections.at(-1),
    ).toMatchObject({
      status: "invalid",
    });
    expect(apply({}).aiProviderConnections.at(-1)).toMatchObject({
      status: "pending",
    });
    expect(apply({ configured: false })).toMatchObject({
      openRouterApiKeyStatus: null,
      aiProviderConnections: others,
    });
  });
});

describe("AI provider values", () => {
  it("keeps only complete provider connections", () => {
    const complete = {
      id: "c1",
      provider: "codex",
      authMode: "subscription",
      status: "connected",
    };

    expect(
      normalizeAiProviderConnectionSummaries([
        { ...complete, secret: "x" },
        { ...complete, id: " " },
        { ...complete, provider: "unknown" },
        { ...complete, authMode: "password" },
        { ...complete, status: "odd" },
        null,
      ]),
    ).toEqual([complete]);
    expect(normalizeAiProviderConnectionSummaries("x")).toEqual([]);
  });

  it("keeps only a known external agent and destination", () => {
    expect(
      normalizeExternalAgentLaunchPreference({
        provider: "claude",
        destination: "web",
        extra: 1,
      }),
    ).toEqual({ provider: "claude", destination: "web" });
    expect(
      normalizeExternalAgentLaunchPreference({
        provider: "openrouter",
        destination: "web",
      }),
    ).toEqual({ provider: "openrouter", destination: "web" });
    expect(
      normalizeExternalAgentLaunchPreference({
        provider: "claude",
        destination: "phone",
      }),
    ).toBeNull();
  });
});

describe("AI chat settings", () => {
  it("keeps model IDs only, and the details of the catalog models", () => {
    expect(
      hydrateAIChat({
        selectedModels: [{ id: "a", name: "A" }, { id: " " }, "b"],
        selectedModelDetails: [{ id: "a", name: "A" }, { id: "b" }],
      }),
    ).toMatchObject({
      selectedModels: [{ id: "a" }],
      selectedModelDetails: [{ id: "a", name: "A" }],
    });
  });

  it("uses the selected model as the default chat model", () => {
    const { chat } = SETTINGS_CONFIG.aiChat.config.default_models;
    expect(
      hydrateAIChat({ selectedModelId: null }).default_models.chat,
    ).toEqual(chat);
    expect(hydrateAIChat({ selectedModelId: "a" }).default_models.chat).toEqual(
      {
        id: "a",
        name: "a",
      },
    );
    expect(
      hydrateAIChat({
        selectedModelId: "a",
        default_models: { chat: { id: "b", name: "B", extra: 1 } },
      }).default_models.chat,
    ).toEqual({ id: "b", name: "B" });
    expect(
      hydrateAIChat({ selectedModelId: "a", default_models: { chat: {} } })
        .default_models.chat,
    ).toBeNull();
  });

  it("reads the key status, or makes it from a saved key", () => {
    const saved = hydrateAIChat({ openRouterApiKey: OPENROUTER_KEY });
    expect(saved.openRouterApiKeyStatus).toEqual({
      valid: true,
      maskedKey: MASKED_KEY,
    });
    expect(saved.aiProviderConnections.map(({ id }) => id)).toEqual([
      "openrouter",
    ]);
    expect(
      hydrateAIChat({
        openRouterApiKeyStatus: {
          valid: false,
          maskedKey: " ",
          validatedAt: 1,
          invalidatedAt: Number.NaN,
          errorMessage: "Bad",
        },
      }).openRouterApiKeyStatus,
    ).toEqual({
      valid: false,
      maskedKey: null,
      validatedAt: 1,
      errorMessage: "Bad",
    });
  });

  it("drops provider runtime connections and models that are not complete", () => {
    const model = { id: " m1 ", name: "M1", provider: "claude" };
    const { providerRuntime, selectedModelSource } = hydrateAIChat({
      selectedModelSource: {
        type: "provider_runtime",
        connectionId: "c1",
        extra: 1,
      },
      providerRuntime: {
        connectionId: "c1",
        connections: {
          c1: {
            provider: "claude",
            selectedModelId: "m1",
            modelsUpdatedAt: 5,
            availableModels: [
              { ...model, contextWindowTokens: 0, supportsThinking: false },
              { ...model, provider: "grok" },
              { ...model, name: "" },
            ],
          },
          c2: { provider: "unknown" },
        },
      },
    });

    expect(selectedModelSource).toEqual({
      type: "provider_runtime",
      connectionId: "c1",
    });
    expect(providerRuntime).toEqual({
      connectionId: "c1",
      connections: {
        c1: {
          provider: "claude",
          selectedModelId: "m1",
          modelsUpdatedAt: 5,
          availableModels: [
            {
              id: "m1",
              name: "M1",
              provider: "claude",
              isDefault: false,
              supportsThinking: false,
            },
          ],
        },
      },
    });
  });

  it("stores the runtime choice in the model ID, without cached provider data", () => {
    const connections = {
      c1: { provider: "claude", selectedModelId: "m1", modelsUpdatedAt: 5 },
    };
    const stored = serializeAIChat({
      selectedModelId: "old",
      selectedModelSource: { type: "provider_runtime", connectionId: "c1" },
      selectedModels: [{ id: "a", name: "A" }],
      selectedModelDetails: [{ id: "a", name: "A" }],
      providerRuntime: { connectionId: "c1", connections },
    })!;

    expect(stored).toMatchObject({
      selectedModelId: createProviderRuntimeModelSelectionValue("claude", "m1"),
      selectedModelSource: null,
      selectedModels: [{ id: "a" }],
      providerRuntime: {
        connectionId: null,
        connections: { c1: { ...connections.c1, selectedModelId: null } },
      },
    });
    expect(stored).not.toHaveProperty("aiProviderConnections");
    expect(stored).not.toHaveProperty("selectedModelDetails");
  });

  it("keeps an OpenRouter choice as it is", () => {
    expect(
      serializeAIChat({
        selectedModelId: "vendor/model",
        selectedModelSource: { type: "openrouter" },
      }),
    ).toMatchObject({
      selectedModelId: "vendor/model",
      selectedModelSource: { type: "openrouter" },
    });
  });
});

describe("user settings storage", () => {
  it("fills missing or wrong values with the defaults", () => {
    const settings = hydrateUserSettingsFromStorage({
      kindleImport: { syncsPerDay: 99, status: "odd", lastSyncAt: 5 },
      [SETTINGS_CONFIG.shortcuts.actions[0].id]: { shortcut: ["x"] },
      xIntegration: { enabledSaveTypes: ["odd"], enabled: "yes" },
    });
    const defaults = hydrateUserSettingsFromStorage(null);

    expect(settings).toEqual({
      ...defaults,
      kindleImport: {
        ...defaults.kindleImport,
        config: { ...defaults.kindleImport.config, syncsPerDay: 24 },
      },
      xIntegration: {
        ...defaults.xIntegration,
        config: { ...defaults.xIntegration.config, enabledSaveTypes: [] },
      },
    });
  });

  it("returns the stored values after a write and a read", () => {
    const [firstAction] = SETTINGS_CONFIG.shortcuts.actions;
    const settings = hydrateUserSettingsFromStorage({
      [SETTINGS_CONFIG.shortcuts.id]: { enabled: false, blocklist: ["a.com"] },
      [firstAction.id]: { enabled: false, shortcut: ["k", "l"] },
      [SETTINGS_CONFIG.highlightColors.id]: {
        colors: { 77: { id: "n", label: "New", value: "#fff" } },
        defaultColor: 77,
      },
      [SETTINGS_CONFIG.hideScrollbars.id]: { enabled: true },
      [SETTINGS_CONFIG.kindleImport.id]: { syncsPerDay: 3, status: "error" },
      [SETTINGS_CONFIG.mobileApp.id]: { lastSeenAt: "2026-01-01" },
    });
    expect(settings.highlightColors.config.colors[77]).toMatchObject({
      label: "New",
    });
    expect(settings.shortcuts.actions[0]!.config).toEqual({
      enabled: false,
      shortcut: ["k", "l"],
    });

    expect(
      hydrateUserSettingsFromStorage(serializeUserSettingsForStorage(settings)),
    ).toEqual(settings);
  });

  it("reads the model shortlist of a whole-row value from the aiChat keys", () => {
    const row = {
      ...hydrateUserSettingsFromStorage(null),
      legacyFirebaseUid: "old-1",
    } as never as Record<string, Record<string, unknown>>;
    row.aiChat = {
      ...row.aiChat,
      selectedModels: [{ id: "row-model" }],
      selectedModelDetails: [{ id: "row-model", name: "Row" }],
    };

    const settings = hydrateUserSettingsFromStorage(row);

    expect(settings.aiChat.config).toMatchObject({
      selectedModels: [{ id: "row-model" }],
      selectedModelDetails: [{ id: "row-model", name: "Row" }],
    });
    expect(settings).toMatchObject({ legacyFirebaseUid: "old-1" });
  });

  it("turns the scrollbar setting on only for true", () => {
    expect(getHideScrollbarsSetting({ enabled: 1 }).config.enabled).toBe(false);
    expect(getHideScrollbarsSetting({ enabled: true }).config.enabled).toBe(
      true,
    );
  });
});

describe("secret settings", () => {
  const stored = {
    [AI_CHAT]: { openRouterApiKey: OPENROUTER_KEY },
    [SETTINGS_CONFIG.mcpServer.id]: { apiKey: "mcp-secret" },
    firestoreMigrationV1: { status: "done" },
  };

  it("removes the secrets and the migration data from the profile cache", () => {
    const settings = sanitizeUserSettingsForProfileCache(stored);

    expect(JSON.stringify(settings)).not.toMatch(/abcdefghijk|mcp-secret/);
    expect(settings.aiChat.config.openRouterApiKeyStatus).toEqual({
      valid: true,
      maskedKey: MASKED_KEY,
    });
    expect(settings).not.toHaveProperty("firestoreMigrationV1");
  });

  it("removes only the OpenRouter key for the client", () => {
    const settings = sanitizeOpenRouterApiKeyForClientSettings(stored);

    expect(settings.aiChat.config.openRouterApiKey).toBe("");
    expect(settings.mcpServer.config).toMatchObject({ apiKey: "mcp-secret" });
    expect(settings).toHaveProperty("firestoreMigrationV1");
  });

  it("keeps a stored secret that a write leaves empty, not one that it sets", () => {
    const next = preserveSensitiveUserSettings({
      currentSettings: stored,
      nextSettings: {
        [AI_CHAT]: { openRouterApiKey: "", masterPrompt: "p" },
        [SETTINGS_CONFIG.mcpServer.id]: { apiKey: "new" },
      },
    });

    expect(next).toEqual({
      [AI_CHAT]: { openRouterApiKey: OPENROUTER_KEY, masterPrompt: "p" },
      [SETTINGS_CONFIG.mcpServer.id]: { apiKey: "new" },
    });
  });
});
