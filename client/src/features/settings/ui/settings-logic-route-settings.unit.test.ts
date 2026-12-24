import { afterEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { INSTAGRAM_SAVE_TYPES } from "@app/common/features/content-tags/types";
import {
  getSettingsSearchMatchScore,
  getSettingsSearchTerms,
  matchesSettingsSearch,
} from "../utils/settings-search";
import { createSettingsLogic, defaultSettings } from "./test-settings-logic";

afterEach(() => {
  vi.useRealTimers();
});

function lastRouteSave(
  bgModules: ReturnType<typeof createSettingsLogic>["bgModules"],
) {
  const calls = bgModules.settings.updateSettingsForSettingsRoute.mock.calls;
  return calls[calls.length - 1][0];
}

describe("settings search", () => {
  it("splits the query into lower-case terms and counts the matched terms", () => {
    expect(getSettingsSearchTerms("  Dark  MODE ")).toEqual(["dark", "mode"]);
    expect(getSettingsSearchTerms()).toEqual([]);
    expect(
      getSettingsSearchMatchScore(
        ["Appearance", ["Dark theme", null], undefined],
        "dark mode theme",
      ),
    ).toBe(2);
    expect(getSettingsSearchMatchScore("anything", " ")).toBe(0);
    expect(matchesSettingsSearch("anything", "")).toBe(true);
    expect(matchesSettingsSearch("Keyboard shortcuts", "short")).toBe(true);
    expect(matchesSettingsSearch("Keyboard shortcuts", "mouse")).toBe(false);
  });

  it("matches against the stored query and opens search links from UI events", async () => {
    const { logic, events } = createSettingsLogic();
    await logic.initialize();
    logic.setSearchQuery("shortcut");
    expect(logic.matchesSearch("Keyboard shortcuts")).toBe(true);
    expect(logic.matchesSearch("Appearance")).toBe(false);
    expect(logic.matchesSearch("Appearance", "appear")).toBe(true);
    await events.emit({
      type: "updateSettingsSearchQuery",
      searchQuery: "ai",
    } as never);
    expect(logic.state.searchLinkQuery).toBe("ai");
    logic.clearSearchLink();
    expect(logic.state.searchLinkQuery).toBeNull();
  });
});

describe("SettingsLogic route settings", () => {
  it("loads the route settings, the secret hints and the X statuses on start", async () => {
    const stored = defaultSettings();
    stored.highlightColors.config.colors[1].value = "#111111";
    const { logic, bgModules, globalLogic } = createSettingsLogic({
      routeSettings: stored,
    });
    await logic.initialize();
    expect(
      globalLogic.plugins.settings.refreshDeferredSettings,
    ).toHaveBeenCalled();
    expect(logic.state.loadSettingsState).toBe("success");
    expect(
      logic.state.settingsForSettingsRoute?.highlightColors.config.colors[1]
        .value,
    ).toBe("#111111");
    expect(logic.state.sensitiveSettingHints).toEqual({ mcpApiKey: "...abcd" });
    expect(logic.state.instanceAdminAccess).toBe(false);
    expect(logic.state.xDeveloperCredentialStatus).toEqual({
      configured: false,
    });
    expect(logic.state.xSyncStatus).toEqual({ connected: false });
    expect(bgModules.settings.manageXSync).toHaveBeenCalledWith({
      action: "status",
    });
    expect(globalLogic.refreshEntitlementsOnce).toHaveBeenCalled();
  });

  it("logs a failed start load and keeps the other loads", async () => {
    const { logic, bgModules, services } = createSettingsLogic();
    const failure = new Error("read failed");
    bgModules.settings.getSettingsForSettingsRoute.mockRejectedValueOnce(
      failure,
    );
    bgModules.settings.getSensitiveSettingHints.mockRejectedValueOnce(failure);
    await logic.initialize();
    expect(logic.state.loadSettingsState).toBe("error");
    expect(services.logger.error).toHaveBeenCalledWith(
      "Failed to load full settings for settings route",
      { error: failure },
    );
    expect(services.logger.error).toHaveBeenCalledWith(
      "Failed to load stored secret hints",
      { error: failure },
    );
    expect(logic.state.xSyncStatus).toEqual({ connected: false });
  });

  it("keeps an edit made while the route settings load", async () => {
    const { logic, bgModules } = createSettingsLogic();
    const read = Promise.withResolvers<null>();
    bgModules.settings.getSettingsForSettingsRoute.mockReturnValueOnce(
      read.promise,
    );
    const start = logic.initialize();
    await vi.waitFor(() =>
      expect(bgModules.settings.getSettingsForSettingsRoute).toHaveBeenCalled(),
    );
    void logic.setSettingEnabled(SETTINGS_CONFIG.mobileApp.id, true);
    read.resolve(null);
    await start;
    expect(logic.state.settingsForSettingsRoute).toBeDefined();
  });

  it("shows a setting at once, saves it and shows the saved message", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const save = logic.setSettingEnabled(SETTINGS_CONFIG.shortcuts.id, false);
    expect(logic.state.settingsForSettingsRoute?.shortcuts.config.enabled).toBe(
      false,
    );
    await save;
    expect(lastRouteSave(bgModules).shortcuts.config.enabled).toBe(false);
    expect(logic.state.settingsMutationState).toBe("success");
    expect(logic.state.showSavedMessage).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(logic.state.showSavedMessage).toBe(false);
  });

  it("restores only the failed fields of a setting and reports the failure", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const failure = new Error("save failed");
    bgModules.settings.updateSettingsForSettingsRoute.mockRejectedValueOnce(
      failure,
    );
    await logic.setSidebarTriggerPosition("top");
    const sidebarTrigger = logic.state.settingsForSettingsRoute?.inpageUi.find(
      (item) => item.id === "sidebarTrigger",
    );
    expect(sidebarTrigger?.localConfig).toMatchObject({ position: "bottom" });
    expect(logic.state.settingsMutationState).toBe("error");
    expect(bgModules.errorHandling.events.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: { context: "settings-update-failed", errorClass: "yellow" },
    });
  });

  it("saves each queued edit with only its own change and keeps a later edit after a failure", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const firstSave = Promise.withResolvers<never>();
    bgModules.settings.updateSettingsForSettingsRoute.mockImplementationOnce(
      () => firstSave.promise,
    );
    const first = logic.setSidebarTriggerSize("large");
    const second = logic.setSidebarTriggerPosition("top");
    const trigger = () =>
      logic.state.settingsForSettingsRoute?.inpageUi.find(
        (item) => item.id === "sidebarTrigger",
      )?.localConfig;
    expect(trigger()).toMatchObject({ size: "large", position: "top" });
    await vi.waitFor(() =>
      expect(
        bgModules.settings.updateSettingsForSettingsRoute,
      ).toHaveBeenCalledTimes(1),
    );
    const firstPayload = lastRouteSave(bgModules).inpageUi.find(
      (item) => item.id === "sidebarTrigger",
    )?.localConfig;
    expect(firstPayload).toMatchObject({ size: "large", position: "bottom" });
    firstSave.reject(new Error("first failed"));
    await first;
    expect(trigger()).toMatchObject({ size: "medium", position: "top" });
    await second;
    const secondPayload = lastRouteSave(bgModules).inpageUi.find(
      (item) => item.id === "sidebarTrigger",
    )?.localConfig;
    expect(secondPayload).toMatchObject({ size: "medium", position: "top" });
    expect(trigger()).toMatchObject({ size: "medium", position: "top" });
  });

  it("saves a queued edit without the edits queued after it", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const firstSave = Promise.withResolvers<never>();
    bgModules.settings.updateSettingsForSettingsRoute.mockImplementationOnce(
      () => firstSave.promise,
    );
    const first = logic.setSidebarTriggerSize("large");
    const second = logic.setSidebarTriggerPosition("top");
    const third = logic.setSidebarTriggerSize("small");
    firstSave.reject(new Error("first failed"));
    await first;
    await vi.waitFor(() =>
      expect(
        bgModules.settings.updateSettingsForSettingsRoute,
      ).toHaveBeenCalledTimes(2),
    );
    expect(
      lastRouteSave(bgModules).inpageUi.find(
        (item) => item.id === "sidebarTrigger",
      )?.localConfig,
    ).toMatchObject({ size: "medium", position: "top" });
    await second;
    await third;
    expect(
      lastRouteSave(bgModules).inpageUi.find(
        (item) => item.id === "sidebarTrigger",
      )?.localConfig,
    ).toMatchObject({ size: "small", position: "top" });
  });

  it("changes highlight colors locally and saves them", async () => {
    const { logic, bgModules, events } = createSettingsLogic();
    const emitted: unknown[] = [];
    events.listen((event) => {
      emitted.push(event);
    });
    await logic.initialize();
    await logic.setHighlightColor("9", "#000000");
    expect(emitted).toEqual([]);
    await logic.setHighlightColor("2", "#222222");
    expect(
      logic.state.settingsForSettingsRoute?.highlightColors.config.colors[2],
    ).toEqual({ id: "2", label: "Green", value: "#222222" });
    expect(emitted).toEqual([{ type: "highlightColorSettingChange" }]);
    await logic.saveHighlightColor("2", "#222222");
    expect(
      lastRouteSave(bgModules).highlightColors.config.colors[2].value,
    ).toBe("#222222");

    await logic.saveHighlightColor("3", "#333333");
    expect(lastRouteSave(bgModules).highlightColors.config.colors[3]).toEqual({
      id: "3",
      label: "Blue",
      value: "#333333",
    });
    await logic.saveHighlightColor("7", "#777777");
    expect(lastRouteSave(bgModules).highlightColors.config.colors[7]).toEqual({
      id: "7",
      label: "7",
      value: "#777777",
    });
    await logic.setDefaultHighlightColor("x");
    const saves =
      bgModules.settings.updateSettingsForSettingsRoute.mock.calls.length;
    await logic.setDefaultHighlightColor("4");
    expect(
      bgModules.settings.updateSettingsForSettingsRoute,
    ).toHaveBeenCalledTimes(saves + 1);
    expect(lastRouteSave(bgModules).highlightColors.localConfig).toEqual({
      defaultColor: 4,
    });
  });

  it("restores the color before the choice when its save fails", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const colors = () =>
      logic.state.settingsForSettingsRoute?.highlightColors.config.colors;
    const before = colors();
    bgModules.settings.updateSettingsForSettingsRoute.mockRejectedValueOnce(
      new Error("save failed"),
    );
    await logic.setHighlightColor("2", "#111111");
    await logic.setHighlightColor("2", "#222222");

    await logic.saveHighlightColor("2", "#222222");

    expect(colors()).toEqual(before);
    expect(logic.state.settingsMutationState).toBe("error");
    expect(
      bgModules.errorHandling.events.emitDetached,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        options: { context: "settings-update-failed", errorClass: "yellow" },
      }),
    );
  });

  it("falls back to the global settings and the plain write", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic({
      routeSettings: null,
    });
    const globalSettings = defaultSettings();
    globalSettings.searchResultDateFormat.config.longDatePattern = "PPP";
    globalLogic.plugins.settings.state.settings = globalSettings;
    (
      bgModules.settings as Record<string, unknown>
    ).updateSettingsForSettingsRoute = undefined;
    await logic.initialize();
    await logic.setSearchResultDateFormat({
      shortDatePattern: "d.M.",
      longDatePattern: "PPPP",
    });
    expect(bgModules.settings.updateSettings).toHaveBeenCalledTimes(1);
    expect(
      bgModules.settings.updateSettings.mock.calls[0][0].searchResultDateFormat
        .config,
    ).toEqual({ shortDatePattern: "d.M.", longDatePattern: "PPPP" });
  });
});

describe("SettingsLogic setting edits", () => {
  it("saves integration save types, sidebar values, shortcuts, flags and blocklists", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const config = (id: string) =>
      (
        lastRouteSave(bgModules) as unknown as Record<
          string,
          { config: Record<string, unknown> }
        >
      )[id];

    await logic.setXIntegrationEnabled(false);
    expect(lastRouteSave(bgModules).xIntegration.config.enabled).toBe(false);
    await logic.setXIntegrationSaveTypeEnabled("like", false);
    expect(
      lastRouteSave(bgModules).xIntegration.config.enabledSaveTypes,
    ).not.toContain("like");
    expect(bgModules.settings.manageXSync).not.toHaveBeenCalledWith({
      action: "settings-changed",
    });
    await logic.setInstagramIntegrationSaveTypeEnabled(
      INSTAGRAM_SAVE_TYPES[0],
      false,
    );
    await logic.setTikTokIntegrationSaveTypeEnabled("like", false);
    await logic.setFacebookReelsIntegrationSaveTypeEnabled("bookmark", false);
    await logic.setYoutubeShortsIntegrationSaveTypeEnabled("like", false);
    expect(config("instagramIntegration").config.enabledSaveTypes).toEqual(
      INSTAGRAM_SAVE_TYPES.slice(1),
    );
    expect(config("tiktokIntegration").config.enabledSaveTypes).toEqual([
      "bookmark",
    ]);
    expect(config("facebookReelsIntegration").config.enabledSaveTypes).toEqual([
      "like",
    ]);
    expect(config("youtubeShortsIntegration").config.enabledSaveTypes).toEqual([
      "bookmark",
    ]);

    logic.selectSidebarMode("nope");
    logic.selectSidebarMode("overlay");
    logic.setSidebarWidthFromInput("-3");
    logic.setSidebarWidthFromInput("420");
    logic.selectSidebarTriggerSize("small");
    logic.selectSidebarTriggerPosition("top");
    await vi.waitFor(() =>
      expect(
        logic.state.settingsForSettingsRoute?.inpageUi.find(
          (item) => item.id === "sidebarMode",
        )?.localConfig,
      ).toMatchObject({ mode: "overlay", sidebarWidth: 420 }),
    );

    await logic.setShortcutActionEnabled("search", false);
    await logic.setShortcutActionShortcut("askAi", ["alt", "q"]);
    const actions = lastRouteSave(bgModules).shortcuts.actions;
    expect(actions.find((action) => action.id === "search")?.config).toEqual({
      enabled: false,
      shortcut: ["alt", "f"],
    });
    expect(actions.find((action) => action.id === "askAi")?.config).toEqual({
      enabled: true,
      shortcut: ["alt", "q"],
    });

    await logic.saveBlocklist(SETTINGS_CONFIG.shortcuts.id, ["a.example"]);
    expect(lastRouteSave(bgModules).shortcuts.config.blocklist).toEqual([
      "a.example",
    ]);
    const saves =
      bgModules.settings.updateSettingsForSettingsRoute.mock.calls.length;
    logic.setConfiguredSettingEnabled({ id: "noConfig" }, true);
    logic.setConfiguredSettingEnabled(
      { id: SETTINGS_CONFIG.shortcuts.id, config: {} },
      false,
    );
    await vi.waitFor(() =>
      expect(
        bgModules.settings.updateSettingsForSettingsRoute,
      ).toHaveBeenCalledTimes(saves + 1),
    );
  });

  it("tells X sync about a changed save type when sync is connected", async () => {
    const { logic, bgModules } = createSettingsLogic();
    bgModules.settings.manageXSync.mockResolvedValue({
      status: { connected: true },
    });
    await logic.initialize();
    await logic.setXIntegrationSaveTypeEnabled("bookmark", false);
    expect(bgModules.settings.manageXSync).toHaveBeenLastCalledWith({
      action: "settings-changed",
    });
  });

  it("does not tell X sync when the save type change failed", async () => {
    const { logic, bgModules } = createSettingsLogic();
    bgModules.settings.manageXSync.mockResolvedValue({
      status: { connected: true },
    });
    await logic.initialize();
    bgModules.settings.updateSettingsForSettingsRoute.mockRejectedValueOnce(
      new Error("save failed"),
    );
    await logic.setXIntegrationSaveTypeEnabled("bookmark", false);
    expect(bgModules.settings.manageXSync).not.toHaveBeenCalledWith({
      action: "settings-changed",
    });
  });
});
