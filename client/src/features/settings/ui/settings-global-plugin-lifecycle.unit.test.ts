import { describe, expect, it, vi } from "vitest";
import type { UserSettings } from "@app/common/features/users/types";
import {
  connectionSummary,
  createSettingsPlugin,
  defaultSettings,
  lastSaved,
} from "./test-settings-global-plugin";

function settingsWithConnections(ids: string[]): UserSettings {
  const settings = defaultSettings();
  settings.aiChat.config.aiProviderConnections = ids.map((id) =>
    connectionSummary(id),
  );
  return settings;
}

function connectionIds(settings: UserSettings | undefined) {
  return settings?.aiChat.config.aiProviderConnections.map(
    (connection) => connection.id,
  );
}

describe("SettingsGlobalLogicPlugin lifecycle", () => {
  it("finishes a queued stored config write after the close", async () => {
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: defaultSettings() },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const first = Promise.withResolvers<UserSettings>();
    deps.settings.updateSettings.mockReturnValueOnce(first.promise);
    const firstWrite = plugin.updateSidebarTriggerSize("large");
    const queuedWrite = plugin.updateSidebarTriggerPosition("top");
    await vi.waitFor(() =>
      expect(deps.settings.updateSettings).toHaveBeenCalledTimes(1),
    );
    await plugin.cleanup();
    first.resolve(lastSaved(deps));
    await Promise.all([firstWrite, queuedWrite]);
    expect(deps.settings.updateSettings).toHaveBeenCalledTimes(2);
    expect(
      lastSaved(deps).inpageUi.find((item) => item.id === "sidebarTrigger")
        ?.localConfig,
    ).toMatchObject({ position: "top" });
  });

  it("gives the failure of a stored config write to its caller after the close", async () => {
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: defaultSettings() },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const saving = Promise.withResolvers<UserSettings>();
    deps.settings.updateSettings.mockReturnValueOnce(saving.promise);
    const write = plugin.updateSidebarTriggerSize("large");
    const failure = new Error("save failed");
    const failed = expect(write).rejects.toBe(failure);
    await vi.waitFor(() =>
      expect(deps.settings.updateSettings).toHaveBeenCalledTimes(1),
    );
    await plugin.cleanup();
    saving.reject(failure);
    await failed;

    await plugin.updateSidebarTriggerPosition("top");
    expect(deps.settings.updateSettings).toHaveBeenCalledTimes(2);
  });

  it("keeps newer connection events over the result of a slower refresh", async () => {
    const { plugin, deps, aiExecutionsEvents } = createSettingsPlugin({
      user: { id: "user-1", settings: settingsWithConnections(["c1"]) },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const refresh = Promise.withResolvers<UserSettings>();
    deps.settings.refreshSettings.mockReturnValueOnce(refresh.promise);
    const refreshing = plugin.refreshDeferredSettings();
    await aiExecutionsEvents.emit({
      type: "connectionChanged",
      connection: connectionSummary("c2"),
    });
    expect(connectionIds(plugin.state.settings)).toEqual(["c2", "c1"]);
    refresh.resolve(settingsWithConnections(["c1"]));
    await refreshing;
    expect(connectionIds(plugin.state.settings)).toEqual(["c2", "c1"]);
    expect(plugin.state.aiProviderConnectionsLoadState).toBe("success");
  });

  it("ignores the result of a refresh that an earlier load started", async () => {
    const { plugin, deps } = createSettingsPlugin({
      user: { id: "user-1", settings: settingsWithConnections(["c1"]) },
    });
    await plugin.initialize();
    await plugin.loadSettings();
    const refresh = Promise.withResolvers<UserSettings>();
    deps.settings.refreshSettings.mockReturnValueOnce(refresh.promise);
    const refreshing = plugin.refreshDeferredSettings();
    await plugin.loadSettings();
    refresh.resolve(settingsWithConnections(["old"]));
    await refreshing;
    expect(connectionIds(plugin.state.settings)).toEqual(["c1"]);
  });
});
