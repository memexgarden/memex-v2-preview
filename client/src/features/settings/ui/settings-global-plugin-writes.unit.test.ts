import { describe, expect, it, vi } from "vitest";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import {
  connectionSummary,
  createSettingsPlugin,
  defaultSettings,
  lastSaved,
} from "./test-settings-global-plugin";

describe("SettingsGlobalLogicPlugin stored configs", () => {
  it("normalizes each stored config when a setting changes", async () => {
    const { plugin, deps } = createSettingsPlugin();
    await plugin.initialize();
    await plugin.updateSettingConfig(SETTINGS_CONFIG.kindleImport.id, {
      syncsPerDay: 99.4,
      marketplaceDomain: null,
      lastSyncAt: 5,
    });
    expect(lastSaved(deps).kindleImport.config).toEqual({
      ...SETTINGS_CONFIG.kindleImport.config,
      syncsPerDay: 24,
      marketplaceDomain: null,
    });

    await plugin.updateSettingConfig(SETTINGS_CONFIG.xIntegration.id, {
      enabled: "yes",
      enabledSaveTypes: ["bookmark", "nope", "bookmark", "like"],
    });
    expect(lastSaved(deps).xIntegration.config).toEqual({
      enabled: SETTINGS_CONFIG.xIntegration.config.enabled,
      enabledSaveTypes: ["bookmark", "like"],
    });

    await plugin.updateSettingConfig(SETTINGS_CONFIG.highlightColors.id, {
      colors: { 2: { id: "2", label: "Mint", value: "#00ff00" } },
      defaultColor: "3",
    });
    expect(lastSaved(deps).highlightColors).toEqual({
      ...SETTINGS_CONFIG.highlightColors,
      config: {
        colors: {
          ...SETTINGS_CONFIG.highlightColors.config.colors,
          2: { id: "2", label: "Mint", value: "#00ff00" },
        },
      },
    });

    await plugin.updateSettingConfig(
      SETTINGS_CONFIG.searchResultDateFormat.id,
      { shortDatePattern: "d.M." },
    );
    expect(lastSaved(deps).searchResultDateFormat.config).toEqual({
      shortDatePattern: "d.M.",
      longDatePattern:
        SETTINGS_CONFIG.searchResultDateFormat.config.longDatePattern,
    });

    await plugin.updateSettingConfig(SETTINGS_CONFIG.mcpServer.id, {
      apiKey: "mcp-key",
    });
    await plugin.updateSettingConfig(SETTINGS_CONFIG.mobileApp.id, {
      lastSeenAt: "2026-12-01T00:00:00.000Z",
    });
    const saved = lastSaved(deps);
    expect(saved.mcpServer.config.apiKey).toBe("mcp-key");
    expect(saved.mobileApp.config).toEqual({
      lastSeenAt: "2026-12-01T00:00:00.000Z",
    });
    expect(saved).not.toHaveProperty("mcpConnected");
    expect(plugin.state.settings).toEqual({
      ...saved,
      mcpConnected: undefined,
    });
    expect(deps.events.emitDetached).toHaveBeenCalledWith({
      type: "highlightColorSettingChange",
    });
  });

  it("normalizes the stored AI chat config and keeps the runtime connections", async () => {
    const stored = defaultSettings();
    stored.aiChat.config.aiProviderConnections = [connectionSummary("c1")];
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: stored },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    await plugin.updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
      openRouterApiKey: "sk-or-v1-1234567890abcdef",
      openRouterApiKeyStatus: undefined,
      masterPrompt: 7,
      selectedModels: [
        { id: "model-a", name: "Model A", contextWindowTokens: 1000 },
        { id: " ", name: "blank" },
        { id: "model-b", contextWindowTokens: -1 },
        { id: "model-c" },
      ],
      selectedModelId: "model-a",
      selectedModelSource: { type: "provider_runtime", connectionId: "c1" },
      selectedThinkingLevel: null,
      includeWebResults: false,
      default_models: undefined,
      providerRuntime: {
        connectionId: "c1",
        connections: {
          c1: {
            provider: "codex",
            selectedModelId: null,
            availableModels: [],
            modelsUpdatedAt: 1,
          },
        },
      },
    });
    const aiChat = lastSaved(deps).aiChat;
    expect(aiChat.config).toMatchObject({
      openRouterApiKey: "sk-or-v1-1234567890abcdef",
      masterPrompt: "",
      selectedModels: [
        { id: "model-a", name: "Model A", contextWindowTokens: 1000 },
        { id: "model-c" },
      ],
      selectedModelId: "model-a",
      selectedModelSource: { type: "provider_runtime", connectionId: "c1" },
      selectedThinkingLevel: null,
      includeWebResults: false,
      aiProviderConnections: [connectionSummary("c1")],
      providerRuntime: {
        connectionId: "c1",
        connections: {
          c1: {
            provider: "codex",
            selectedModelId: null,
            availableModels: [],
            modelsUpdatedAt: 1,
          },
        },
      },
      default_models: { chat: { id: "model-a", name: "Model A" } },
      default_thinking_levels: {
        chat: SETTINGS_CONFIG.aiChat.config.default_thinking_levels.chat,
      },
    });
    expect(aiChat.config.openRouterApiKeyStatus).toMatchObject({
      valid: true,
    });
    expect(aiChat.config.openRouterApiKeyStatus?.maskedKey).toEqual(
      expect.any(String),
    );

    await plugin.updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
      openRouterApiKey: "",
      openRouterApiKeyStatus: {
        valid: false,
        maskedKey: " ",
        validatedAt: 3,
        invalidatedAt: Number.NaN,
        errorMessage: "expired",
      },
      selectedModelSource: { type: "other" },
      default_models: { chat: { id: "x", name: "" } },
    });
    expect(lastSaved(deps).aiChat.config).toMatchObject({
      openRouterApiKeyStatus: {
        valid: false,
        maskedKey: null,
        validatedAt: 3,
        errorMessage: "expired",
      },
      selectedModelSource: null,
      default_models: { chat: null },
    });
  });

  it("changes the highlight colors, the sidebar and the feature flags", async () => {
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: defaultSettings() },
    });
    await plugin.initialize();
    await plugin.loadSettings();

    await plugin.updateHighlightColorsConfig({
      colorId: "2",
      colorValue: "#123456",
      defaultColor: 3,
    });
    expect(lastSaved(deps).highlightColors).toEqual({
      ...SETTINGS_CONFIG.highlightColors,
      config: {
        colors: {
          ...SETTINGS_CONFIG.highlightColors.config.colors,
          2: { id: "2", label: "Green", value: "#123456" },
        },
      },
      localConfig: { defaultColor: 3 },
    });
    await plugin.updateHighlightDefaultColorLocal(4);
    expect(lastSaved(deps).highlightColors.localConfig).toEqual({
      defaultColor: 4,
    });

    deps.events.emitDetached.mockClear();
    plugin.updateHighlightColorLocally("9", "#000000");
    expect(deps.events.emitDetached).not.toHaveBeenCalled();
    plugin.updateHighlightColorLocally("1", "#000000");
    expect(plugin.state.settings?.highlightColors.config.colors[1]).toEqual({
      ...SETTINGS_CONFIG.highlightColors.config.colors[1],
      value: "#000000",
    });
    expect(deps.events.emitDetached).toHaveBeenCalledWith({
      type: "highlightColorSettingChange",
    });
    await plugin.persistCurrentSettings();
    expect(lastSaved(deps).highlightColors.config.colors[1].value).toBe(
      "#000000",
    );

    await plugin.updateSidebarTriggerPosition("bottom");
    await plugin.updateSidebarTriggerSize("large");
    await plugin.updateSidebarModeLocalConfig({
      mode: "overlay",
      sidebarWidth: 480,
    });
    const inpageUi = lastSaved(deps).inpageUi;
    expect(
      inpageUi.find((item) => item.id === "sidebarTrigger")?.localConfig,
    ).toMatchObject({ position: "bottom", size: "large" });
    expect(
      inpageUi.find((item) => item.id === "sidebarMode")?.localConfig,
    ).toMatchObject({ mode: "overlay", sidebarWidth: 480 });

    const flagId = Object.keys(
      plugin.state.settings!.featureFlags.config,
    )[0] as keyof typeof SETTINGS_CONFIG.featureFlags.config;
    if (flagId) {
      await plugin.updateFeatureFlagConfig({
        ...plugin.state.settings!.featureFlags.config,
        [flagId]: !plugin.state.settings!.featureFlags.config[flagId],
      });
      expect(lastSaved(deps).featureFlags.config[flagId]).toBe(
        plugin.state.settings!.featureFlags.config[flagId],
      );
    }
  });

  it("runs queued changes one after another and reports a failed change", async () => {
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: defaultSettings() },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const first = Promise.withResolvers<void>();
    const order: string[] = [];
    deps.settings.updateSettings.mockImplementationOnce(async (settings) => {
      order.push("first-start");
      await first.promise;
      order.push("first-end");
      return settings;
    });
    deps.settings.updateSettings.mockImplementationOnce(async () => {
      order.push("second");
      throw new Error("save failed");
    });
    const firstSave = plugin.updateSidebarTriggerSize("small");
    const secondSave = plugin.updateSidebarTriggerPosition("top");
    await Promise.resolve();
    expect(plugin.state.settingsMutationState).toBe("running");
    first.resolve();
    await firstSave;
    await expect(secondSave).rejects.toThrow("save failed");
    expect(order).toEqual(["first-start", "first-end", "second"]);
    expect(plugin.state.settingsMutationState).toBe("error");
  });
});

describe("SettingsGlobalLogicPlugin loads", () => {
  it("loads missing model lists, saves them and reports the failures", async () => {
    const stored = defaultSettings();
    stored.aiChat.config.aiProviderConnections = [
      connectionSummary("c1"),
      connectionSummary("c2"),
      connectionSummary("c3", { status: "reauthentication_required" }),
      connectionSummary("or", { provider: "openrouter" }),
      connectionSummary("c4"),
    ];
    stored.aiChat.config.providerRuntime.connections.c4 = {
      provider: "codex",
      selectedModelId: "m-a",
      availableModels: [
        { id: "m-a", name: "Alpha", provider: "codex", isDefault: false },
      ],
      modelsUpdatedAt: 1,
    };
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: stored },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const failure = new Error("models failed");
    deps.aiExecutions.listConnectionModels.mockImplementation(
      async (connectionId: string) => {
        if (connectionId === "c2") throw failure;
        return [
          { id: "m-b", name: "Beta" },
          { id: "m-a", name: "Alpha" },
        ];
      },
    );
    await expect(plugin.loadMissingProviderRuntimeModels()).rejects.toBe(
      failure,
    );
    expect(deps.aiExecutions.listConnectionModels.mock.calls).toEqual([
      ["c1"],
      ["c2"],
    ]);
    const connections =
      lastSaved(deps).aiChat.config.providerRuntime.connections;
    expect(Object.keys(connections)).toEqual(["c4", "c1"]);
    expect(connections.c1).toMatchObject({
      provider: "codex",
      selectedModelId: null,
      availableModels: [
        { id: "m-a", name: "Alpha" },
        { id: "m-b", name: "Beta" },
      ],
    });
    expect(deps.errorHandling.events.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: {
        context: "load-provider-runtime-models",
        errorClass: "yellow",
      },
    });
  });

  it("keeps the loaded model lists but reports no failed list after cleanup", async () => {
    const stored = defaultSettings();
    stored.aiChat.config.aiProviderConnections = [
      connectionSummary("c1"),
      connectionSummary("c2"),
    ];
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: stored },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const failure = new Error("models failed");
    deps.aiExecutions.listConnectionModels.mockImplementation(
      async (connectionId: string) => {
        if (connectionId === "c2") throw failure;
        return [{ id: "m-a", name: "Alpha" }];
      },
    );
    const save = Promise.withResolvers<void>();
    deps.settings.updateSettings.mockImplementationOnce(async (settings) => {
      await save.promise;
      return settings;
    });

    const load = plugin.loadMissingProviderRuntimeModels();
    await vi.waitFor(() =>
      expect(deps.settings.updateSettings).toHaveBeenCalledTimes(1),
    );
    const cleanup = plugin.cleanup();
    save.resolve();

    await expect(load).rejects.toBe(failure);
    await cleanup;
    expect(
      Object.keys(lastSaved(deps).aiChat.config.providerRuntime.connections),
    ).toEqual(["c1"]);
    expect(deps.errorHandling.events.emitDetached).not.toHaveBeenCalled();
  });

  it("loads the X sync status", async () => {
    const { plugin, deps, setUser } = createSettingsPlugin();
    await plugin.initialize();
    await plugin.loadXSyncStatus();
    expect(plugin.state.xSyncStatus).toEqual({
      state: "loaded",
      userId: "user-1",
      status: { connected: false },
    });
    setUser(null);
    await plugin.loadXSyncStatus();
    expect(plugin.state.xSyncStatus).toEqual({ state: "signed-out" });
    const failure = new Error("status failed");
    deps.auth.getCurrentAuthUser.mockRejectedValueOnce(failure);
    await plugin.loadXSyncStatus();
    expect(plugin.state.xSyncStatus).toEqual({ state: "error" });
    expect(deps.errorHandling.events.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: {
        context: "load-x-sync-status-on-x-page",
        errorClass: "yellow",
      },
    });
  });

  it("drops a status that arrives after a restart", async () => {
    const { plugin, deps } = createSettingsPlugin();
    const status = Promise.withResolvers<{ status: { connected: boolean } }>();
    deps.settings.manageXSync.mockReturnValueOnce(status.promise);
    await plugin.initialize();
    const load = plugin.loadXSyncStatus();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await plugin.cleanup();
    await plugin.initialize();
    status.resolve({ status: { connected: true } });
    await load;
    expect(plugin.state.xSyncStatus).toBeUndefined();
  });
});

it("keeps the signed-out status when an earlier X sync read finishes", async () => {
  const { plugin, deps, setUser } = createSettingsPlugin();
  const pending = Promise.withResolvers<{ status: { connected: boolean } }>();
  deps.settings.manageXSync.mockReturnValueOnce(pending.promise);
  await plugin.initialize();
  const first = plugin.loadXSyncStatus();
  await vi.waitFor(() => expect(deps.settings.manageXSync).toHaveBeenCalled());
  setUser(null);
  await plugin.loadXSyncStatus();
  pending.resolve({ status: { connected: true } });
  await first;
  expect(plugin.state.xSyncStatus).toEqual({ state: "signed-out" });
  await plugin.cleanup();
});

it("keeps the X sync status when the profile loads during the read", async () => {
  const { plugin, deps, setUser } = createSettingsPlugin({ user: null });
  deps.auth.getCurrentAuthUser.mockResolvedValue({ uid: "user-1" });
  const pending = Promise.withResolvers<{ status: { connected: boolean } }>();
  deps.settings.manageXSync.mockReturnValueOnce(pending.promise);
  const load = plugin.loadXSyncStatus();
  await vi.waitFor(() => expect(deps.settings.manageXSync).toHaveBeenCalled());
  setUser({ id: "user-1" });
  await plugin.initialize();
  pending.resolve({ status: { connected: true } });
  await load;
  expect(plugin.state.xSyncStatus).toEqual({
    state: "loaded",
    userId: "user-1",
    status: { connected: true },
  });
  await plugin.cleanup();
});

it("discards the X sync status of another account than the loaded profile", async () => {
  const { plugin, deps, setUser } = createSettingsPlugin({ user: null });
  deps.auth.getCurrentAuthUser.mockResolvedValue({ uid: "user-1" });
  const pending = Promise.withResolvers<{ status: { connected: boolean } }>();
  deps.settings.manageXSync.mockReturnValueOnce(pending.promise);
  const load = plugin.loadXSyncStatus();
  await vi.waitFor(() => expect(deps.settings.manageXSync).toHaveBeenCalled());
  setUser({ id: "user-2" });
  pending.resolve({ status: { connected: true } });
  await load;
  expect(plugin.state.xSyncStatus).toBeFalsy();
  await plugin.cleanup();
});
