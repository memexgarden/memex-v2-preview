import { describe, expect, it, vi } from "vitest";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import {
  connectionSummary,
  createSettingsPlugin,
  defaultSettings,
  SHIFT_OPTIONS,
  VOICE_OPTIONS,
} from "./test-settings-global-plugin";

describe("SettingsGlobalLogicPlugin settings load", () => {
  it("fills missing settings from the defaults, binds the enabled shortcuts and refreshes on request", async () => {
    const stored = defaultSettings();
    stored.shortcuts.actions = stored.shortcuts.actions.map((action) =>
      action.id === "addTag"
        ? { ...action, config: { ...action.config, enabled: false } }
        : action,
    );
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: stored },
    });
    await plugin.initialize();
    await plugin.loadSettings();

    expect(plugin.state.settingsLoadState).toBe("success");
    expect(plugin.state.aiProviderConnectionsLoadState).toBe("pristine");
    expect(deps.settings.getSettings).not.toHaveBeenCalled();
    expect(deps.settings.refreshSettings).not.toHaveBeenCalled();
    const settings = plugin.state.settings!;
    expect(settings.shortcuts.actions.map((action) => action.id)).toEqual(
      SETTINGS_CONFIG.shortcuts.actions.map((action) => action.id),
    );
    expect(settings.highlightColors).toEqual(SETTINGS_CONFIG.highlightColors);
    expect(settings.kindleImport).toEqual(SETTINGS_CONFIG.kindleImport);
    expect(settings.mobileApp.config).toEqual({ lastSeenAt: null });
    expect(deps.updateUserSettings).toHaveBeenLastCalledWith(settings);

    const bound = deps.keyboardShortcuts.bindShortcut.mock.calls.map((call) => [
      call[0],
      call[2],
    ]);
    expect(bound).toEqual(
      SETTINGS_CONFIG.shortcuts.actions
        .filter((action) => action.id !== "addTag")
        .map((action) => [
          action.config.shortcut,
          action.id === "toggleAudioRecording"
            ? VOICE_OPTIONS
            : ["search", "askAi", "savePage"].includes(action.id)
              ? SHIFT_OPTIONS
              : undefined,
        ]),
    );

    const refreshed = defaultSettings();
    refreshed.aiChat.config.aiProviderConnections = [connectionSummary("c1")];
    deps.settings.refreshSettings.mockResolvedValueOnce(refreshed);
    await plugin.refreshDeferredSettings();
    expect(deps.settings.refreshSettings).toHaveBeenCalledTimes(1);
    expect(plugin.state.aiProviderConnectionsLoadState).toBe("success");
    expect(plugin.state.settings?.aiChat.config.aiProviderConnections).toEqual([
      connectionSummary("c1"),
    ]);
  });

  it("reads the settings when the profile has none and reports a failed refresh", async () => {
    const { plugin, deps } = createSettingsPlugin({ user: { id: "user-1" } });
    const failure = new Error("refresh failed");
    deps.settings.refreshSettings.mockRejectedValueOnce(failure);
    await plugin.initialize();
    await plugin.loadSettings();

    expect(deps.settings.getSettings).toHaveBeenCalledTimes(1);
    expect(plugin.state.settingsLoadState).toBe("success");
    await vi.waitFor(() =>
      expect(plugin.state.aiProviderConnectionsLoadState).toBe("error"),
    );
    expect(plugin.state.aiProviderConnectionsLoadError).toBe("refresh failed");
    expect(deps.errorHandling.events.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: {
        context: "refresh-user-settings-ai-provider-connections",
        errorClass: "yellow",
      },
    });
    await plugin.refreshDeferredSettings();
    expect(deps.settings.refreshSettings).toHaveBeenCalledTimes(2);
    expect(plugin.state.aiProviderConnectionsLoadState).toBe("success");
  });

  it("uses the defaults for a signed-out user and binds no shortcut on a blocked page", async () => {
    const { plugin, deps } = createSettingsPlugin({
      user: null,
      currentUrl: "https://blocked.example/page",
    });
    await plugin.initialize();
    await plugin.updateSettingConfig(SETTINGS_CONFIG.shortcuts.id, {
      blocklist: ["blocked.example"],
    });
    expect(plugin.state.settings?.shortcuts.config.blocklist).toEqual([
      "blocked.example",
    ]);
    deps.keyboardShortcuts.bindShortcut.mockClear();
    await plugin.loadSettings();
    expect(plugin.state.settings?.shortcuts.config.blocklist).toEqual([]);
    expect(plugin.state.aiProviderConnectionsLoadState).toBe("success");
    expect(deps.updateUserSettings).not.toHaveBeenCalled();
  });

  it("unbinds the shortcuts and stops listening on cleanup", async () => {
    const stored = defaultSettings();
    const { plugin, deps, settingsEvents, aiExecutionsEvents } =
      createSettingsPlugin({ user: { id: "user-1", settings: stored } });
    await plugin.initialize();
    await plugin.loadSettings();
    expect(settingsEvents.count()).toBe(1);
    expect(aiExecutionsEvents.count()).toBe(1);
    await plugin.cleanup();
    expect(settingsEvents.count()).toBe(0);
    expect(aiExecutionsEvents.count()).toBe(0);
    expect(
      deps.keyboardShortcuts.unbindShortcut.mock.calls.map((call) => call[0]),
    ).toEqual(
      SETTINGS_CONFIG.shortcuts.actions.map((action) => action.config.shortcut),
    );
  });
});

describe("SettingsGlobalLogicPlugin background events", () => {
  it("applies settings changes of the current user and keeps the live connections", async () => {
    const stored = defaultSettings();
    stored.aiChat.config.aiProviderConnections = [connectionSummary("c1")];
    const { plugin, deps, settingsEvents } = createSettingsPlugin({
      user: { id: "user-1", settings: stored },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    deps.keyboardShortcuts.bindShortcut.mockClear();

    const changed = defaultSettings();
    changed.shortcuts.actions = changed.shortcuts.actions.map((action) =>
      action.id === "search"
        ? { ...action, config: { enabled: true, shortcut: ["alt", "z"] } }
        : action,
    );
    await settingsEvents.emit({
      type: "settingsChanged",
      userId: "other-user",
      settings: changed,
    });
    expect(deps.keyboardShortcuts.bindShortcut).not.toHaveBeenCalled();

    await settingsEvents.emit({
      type: "RPC_EVENT",
      args: [{ type: "settingsChanged", userId: "user-1", settings: changed }],
    });
    expect(deps.keyboardShortcuts.unbindShortcut).toHaveBeenCalledWith(
      ["alt", "f"],
      SHIFT_OPTIONS,
    );
    expect(deps.keyboardShortcuts.bindShortcut).toHaveBeenCalledTimes(1);
    expect(deps.keyboardShortcuts.bindShortcut.mock.calls[0][0]).toEqual([
      "alt",
      "z",
    ]);
    expect(plugin.state.settings?.aiChat.config.aiProviderConnections).toEqual([
      connectionSummary("c1"),
    ]);
    expect(deps.updateUserSettings).toHaveBeenLastCalledWith(
      plugin.state.settings,
    );
  });

  it("updates the connection list from connection events", async () => {
    const stored = defaultSettings();
    stored.aiChat.config.aiProviderConnections = [connectionSummary("c1")];
    const { plugin, deps, aiExecutionsEvents } = createSettingsPlugin({
      user: { id: "user-1", settings: stored },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    await aiExecutionsEvents.emit({
      type: "connectionChanged",
      connection: {
        ...connectionSummary("c2", { provider: "claude" }),
        userId: "user-1",
      },
    });
    expect(plugin.state.settings?.aiChat.config.aiProviderConnections).toEqual([
      connectionSummary("c2", { provider: "claude" }),
      connectionSummary("c1"),
    ]);
    await aiExecutionsEvents.emit({
      type: "RPC_EVENT",
      args: [
        {
          type: "connectionChanged",
          connection: {
            ...connectionSummary("c1", { status: "reauthentication_required" }),
          },
        },
      ],
    });
    expect(
      plugin.state.settings?.aiChat.config.aiProviderConnections[1],
    ).toEqual(connectionSummary("c1", { status: "reauthentication_required" }));
    await aiExecutionsEvents.emit({
      type: "connectionChanged",
      connection: connectionSummary("c2", { status: "revoked" }),
    });
    await aiExecutionsEvents.emit({
      type: "connectionDeleted",
      connectionId: "c1",
    });
    expect(plugin.state.settings?.aiChat.config.aiProviderConnections).toEqual(
      [],
    );
    expect(plugin.state.aiProviderConnectionsLoadState).toBe("success");
    expect(deps.settings.refreshSettings).toHaveBeenCalledWith({
      afterPending: true,
    });
    expect(deps.updateUserSettings).toHaveBeenLastCalledWith(
      plugin.state.settings,
    );
  });

  it("reports a failed refresh after a connection change", async () => {
    const { plugin, deps, aiExecutionsEvents } = createSettingsPlugin({
      user: { id: "user-1", settings: defaultSettings() },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const failure = new Error("offline");
    deps.settings.refreshSettings.mockRejectedValueOnce(failure);

    await aiExecutionsEvents.emit({
      type: "connectionDeleted",
      connectionId: "c1",
    });

    await vi.waitFor(() =>
      expect(
        deps.errorHandling.events.emitDetached,
      ).toHaveBeenCalledExactlyOnceWith({
        type: "captureError",
        error: failure,
        options: {
          context: "refresh-user-settings-ai-provider-connections",
          errorClass: "yellow",
        },
      }),
    );
  });

  it("emits a triggered shortcut unless it is the voice shortcut", async () => {
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: defaultSettings() },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const handlerFor = (shortcut: string) =>
      deps.keyboardShortcuts.bindShortcut.mock.calls.find(
        (call) => call[0][1] === shortcut,
      )![1] as (event?: {
        shiftKey?: boolean;
        diagnosticTraceId?: string;
      }) => void;
    handlerFor("f")({ shiftKey: true, diagnosticTraceId: "trace-1" });
    handlerFor("s")();
    handlerFor("r")({ shiftKey: true });
    expect(deps.events.emitDetached.mock.calls.map((call) => call[0])).toEqual([
      {
        type: "shortcutTriggered",
        shortcutId: "search",
        diagnosticTraceId: "trace-1",
        shiftKey: true,
      },
      { type: "shortcutTriggered", shortcutId: "savePage" },
    ]);
  });
});
