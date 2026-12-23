import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ACTION_RIBBON_ORDER,
  type UserSettings,
} from "@app/common/features/users/types";
import {
  KEY_STATUS_CONNECTION,
  model,
  runtimeConnection,
  settingsWith,
  setupSettingsBackgroundLogic,
  USER_ID,
} from "./test-settings-background-logic";

const OTHER_USER_ID = "user-2";
const MCP_CONNECTED = { codex: true, claude: false, grok: false };

function connectionIds(settings: UserSettings | null | undefined) {
  return settings?.aiChat.config.aiProviderConnections.map(
    ({ id, status }) => `${id} ${status}`,
  );
}

function savedKeyStatus() {
  return {
    openRouterApiKeyStatus: {
      valid: true,
      validatedAt: Date.parse("2026-12-01T10:00:00.000Z"),
    },
  } as Partial<UserSettings["aiChat"]["config"]>;
}

describe("SettingsBackgroundLogic refresh", () => {
  it("joins the live connections and the key status", async () => {
    const context = setupSettingsBackgroundLogic({
      stored: settingsWith({ hideScrollbars: true }),
      remote: settingsWith({
        aiChat: {
          ...savedKeyStatus(),
          aiProviderConnections: [runtimeConnection("saved")],
        },
      }),
      connections: [
        runtimeConnection("live-1"),
        runtimeConnection("live-2", { status: "invalid" }),
        runtimeConnection("old", { status: "revoked" }),
      ],
    });

    const settings = await context.logic.refreshSettings();

    expect(connectionIds(settings)).toEqual([
      "live-1 connected",
      "live-2 invalid",
      `${KEY_STATUS_CONNECTION.id} connected`,
    ]);
    expect(settings.hideScrollbars.config.enabled).toBe(true);
    expect(context.updateCachedSettings.mock.calls).toEqual([
      [{ userId: USER_ID, settings }],
    ]);
    expect(context.emitted).toEqual([
      { type: "settingsChanged", userId: USER_ID, settings },
    ]);
  });

  it("publishes the cached settings with the live connections first", async () => {
    const context = setupSettingsBackgroundLogic({
      cached: { id: USER_ID, settings: settingsWith({ hideScrollbars: true }) },
      connections: [runtimeConnection("live")],
    });

    await context.logic.refreshSettings();

    const [first, second] = context.updateCachedSettings.mock.calls;
    expect(first?.[0].settings.hideScrollbars.config.enabled).toBe(true);
    expect(connectionIds(first?.[0].settings)).toEqual(["live connected"]);
    expect(second?.[0].settings.hideScrollbars.config.enabled).toBe(false);
  });

  it("keeps the cached MCP state and model details of the same user", async () => {
    const cachedSettings = settingsWith({
      mcpConnected: MCP_CONNECTED,
      aiChat: { selectedModelDetails: [model("a/one")] },
    });
    const own = setupSettingsBackgroundLogic({
      cached: { id: USER_ID, settings: cachedSettings },
    });
    const other = setupSettingsBackgroundLogic({
      cached: { id: OTHER_USER_ID, settings: cachedSettings },
    });

    const ownSettings = await own.logic.refreshSettings();
    const otherSettings = await other.logic.refreshSettings();

    expect(ownSettings.mcpConnected).toEqual(MCP_CONNECTED);
    expect(
      ownSettings.aiChat.config.selectedModelDetails?.map(({ id }) => id),
    ).toEqual(["a/one"]);
    expect(otherSettings.mcpConnected).toBeUndefined();
    expect(otherSettings.aiChat.config.selectedModelDetails).toBeUndefined();
  });

  it("does not publish the settings after the user changes", async () => {
    const context = setupSettingsBackgroundLogic();
    context.callFunction.mockImplementationOnce(async () => {
      context.session.userId = OTHER_USER_ID;
      return {
        settings: context.remote.settings,
        credential: { state: "saved" },
      };
    });

    await expect(context.logic.refreshSettings()).rejects.toThrow(
      "Authenticated user changed during settings refresh",
    );
    expect(context.emitted).toEqual([]);
  });

  it("shares a running refresh, or starts one after it", async () => {
    const context = setupSettingsBackgroundLogic();

    await Promise.all([
      context.logic.refreshSettings(),
      context.logic.refreshSettings(),
    ]);
    expect(context.callFunction).toHaveBeenCalledTimes(1);

    await Promise.all([
      context.logic.refreshSettings(),
      context.logic.refreshSettings({ afterPending: true }),
    ]);
    expect(context.callFunction).toHaveBeenCalledTimes(3);
  });

  it("answers from the cache and reports a failed refresh behind it", async () => {
    const context = setupSettingsBackgroundLogic({
      cached: { id: USER_ID, settings: settingsWith({ hideScrollbars: true }) },
    });
    const error = new Error("offline");
    context.callFunction.mockRejectedValueOnce(error);

    const settings = await context.logic.getSettings();
    expect(settings?.hideScrollbars.config.enabled).toBe(true);

    await vi.waitFor(() =>
      expect(context.captureError).toHaveBeenCalledWith(error, {
        context: "refresh-cached-current-user-settings",
        errorClass: "yellow",
      }),
    );
  });

  it("fails and reports when the account has no settings", async () => {
    const context = setupSettingsBackgroundLogic();
    context.account.settings = null as never;

    await expect(context.logic.refreshSettings()).rejects.toThrow(
      "Account settings not found during refresh",
    );
    expect(context.captureError).toHaveBeenCalledWith(expect.any(Error), {
      context: "load-account-scrollbar-preference",
      errorClass: "yellow",
    });
  });
});

describe("SettingsBackgroundLogic saves", () => {
  it("returns the saved settings with the joined values of the request", async () => {
    const context = setupSettingsBackgroundLogic({
      cached: {
        id: USER_ID,
        settings: settingsWith({ mcpConnected: MCP_CONNECTED }),
      },
    });
    const request = settingsWith({
      hideScrollbars: true,
      aiChat: {
        aiProviderConnections: [runtimeConnection("live")],
        selectedModelDetails: [model("a/one")],
      },
    });

    const settings =
      await context.logic.updateSettingsForSettingsRoute(request);

    expect(context.setUserSettings).toHaveBeenCalledWith(USER_ID, request, {
      preserveSensitiveSettings: true,
    });
    expect(settings.hideScrollbars.config.enabled).toBe(true);
    expect(settings.mcpConnected).toEqual(MCP_CONNECTED);
    expect(connectionIds(settings)).toEqual(["live connected"]);
    expect(settings.aiChat.config.selectedModelDetails).toEqual([
      model("a/one"),
    ]);
    expect(context.emitted).toEqual([
      { type: "settingsChanged", userId: USER_ID, settings },
    ]);
  });

  it("fails when the stored settings differ from the request", async () => {
    const context = setupSettingsBackgroundLogic();
    context.setUserSettings.mockImplementationOnce(async () => undefined);

    await expect(
      context.logic.updateSettingsForSettingsRoute(
        settingsWith({ hideScrollbars: true }),
      ),
    ).rejects.toThrow("persisted settings do not match requested update");
    expect(context.emitted).toEqual([]);
  });

  it("changes only the order of the sidebar trigger", async () => {
    const remote = settingsWith();
    const trigger = remote.inpageUi.find(({ id }) => id === "sidebarTrigger");
    Object.assign(trigger!, {
      localConfig: { position: "top", size: "large" },
    });
    const context = setupSettingsBackgroundLogic({ remote });
    const order = DEFAULT_ACTION_RIBBON_ORDER.toReversed();

    const settings = await context.logic.updateActionRibbonOrder(order);

    expect(
      settings.inpageUi.find(({ id }) => id === "sidebarTrigger")?.localConfig,
    ).toEqual({ position: "top", size: "large", actionRibbonOrder: order });
    const others = (items: UserSettings["inpageUi"]) =>
      items.filter(({ id }) => id !== "sidebarTrigger");
    const requested = context.setUserSettings.mock.calls[0]![1];
    expect(others(requested.inpageUi)).toEqual(others(remote.inpageUi));
    expect(others(remote.inpageUi)).not.toEqual([]);
  });

  it("creates an MCP API key and shows only its mask", async () => {
    const context = setupSettingsBackgroundLogic();

    const { apiKey } = await context.logic.generateMcpApiKey();

    expect(await context.logic.getMcpApiKey()).toEqual({ apiKey });
    const { mcpApiKey } = await context.logic.getSensitiveSettingHints();
    expect(mcpApiKey).toMatch(/\*+$/);
    expect(mcpApiKey).not.toContain(apiKey);
  });

  it("records the first use of the mobile app only", async () => {
    const context = setupSettingsBackgroundLogic();

    await context.logic.markMobileAppSeen();
    await context.logic.markMobileAppSeen();

    expect(context.setUserSettings).toHaveBeenCalledTimes(1);
    expect(context.account.settings.mobileApp.config.lastSeenAt).toEqual(
      expect.any(String),
    );
  });

  it("stores local settings and clears the local login token", async () => {
    const context = setupSettingsBackgroundLogic();

    await context.logic.setLocalSetting("theme", "dark");
    expect(await context.logic.getLocalSetting("theme")).toBe("dark");
    expect(await context.logic.getLocalSetting("missing")).toBeNull();
    await context.logic.clearLocalAuthToken();
    expect(context.removeItem).toHaveBeenCalledWith("memex-127-auth-token");
  });

  it("tells every tab about the uninstall only after the dialog", async () => {
    const context = setupSettingsBackgroundLogic();
    await context.logic.uninstallSelf();
    expect(context.calls).toEqual(["uninstall dialog", "uninstall event"]);

    const cancelled = setupSettingsBackgroundLogic();
    cancelled.uninstallSelf.mockRejectedValueOnce(new Error("cancelled"));
    await expect(cancelled.logic.uninstallSelf()).rejects.toThrow("cancelled");
    expect(cancelled.emitted).toEqual([]);
  });
});

describe("SettingsBackgroundLogic credentials", () => {
  it("refreshes the connections after it saves an OpenRouter key", async () => {
    const context = setupSettingsBackgroundLogic({
      remote: settingsWith({
        aiChat: {
          aiProviderConnections: [KEY_STATUS_CONNECTION],
        },
      }),
      connections: [
        runtimeConnection("live"),
        runtimeConnection("old", { status: "revoked" }),
      ],
    });

    const settings = await context.logic.saveOpenRouterApiKey("key");

    expect(context.calls).toEqual([
      'function manage-openrouter-key {"action":"save","openRouterApiKey":"key"}',
    ]);
    expect(connectionIds(settings)).toEqual([
      "live connected",
      "openrouter connected",
    ]);
    expect(context.emitted).toHaveLength(1);
  });

  it("runs OpenRouter key changes one at a time, also after a failure", async () => {
    const context = setupSettingsBackgroundLogic();
    let failSave = (_error: Error) => undefined as void;
    context.callFunction.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failSave = reject;
        }),
    );

    const save = context.logic.saveOpenRouterApiKey("key");
    const remove = context.logic.removeOpenRouterApiKey();
    await vi.waitFor(() =>
      expect(context.callFunction).toHaveBeenCalledTimes(1),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(context.callFunction).toHaveBeenCalledTimes(1);

    failSave(new Error("rejected key"));
    await expect(save).rejects.toThrow("rejected key");
    await remove;
    expect(context.calls).toEqual([
      'function manage-openrouter-key {"action":"remove"}',
    ]);
  });

  it("sends the X developer credentials and returns their state", async () => {
    const context = setupSettingsBackgroundLogic();

    expect(await context.logic.getXDeveloperCredentialStatus()).toEqual({
      state: "saved",
    });
    await context.logic.saveXDeveloperCredentials({ clientId: "id" } as never);
    await context.logic.removeXDeveloperCredentials();

    expect(context.calls).toEqual([
      'function manage-x-developer-credentials {"action":"get"}',
      'function manage-x-developer-credentials {"action":"save","credentials":{"clientId":"id"}}',
      'function manage-x-developer-credentials {"action":"remove"}',
    ]);
  });
});

describe("SettingsBackgroundLogic OpenRouter models", () => {
  const models = [model("a/one"), model("b/two"), model("c/three")];
  const ids = (list: Array<{ id: string }>) => list.map(({ id }) => id);

  it("reads each model once and remembers the unavailable ones", async () => {
    const { logic, listModels } = setupSettingsBackgroundLogic({ models });

    expect(
      ids(await logic.fetchOpenRouterModels([" a/one ", "gone", "a/one", ""])),
    ).toEqual(["a/one"]);
    expect(
      ids(await logic.fetchOpenRouterModels(["b/two", "gone", "a/one"])),
    ).toEqual(["b/two", "a/one"]);

    expect(listModels.mock.calls).toEqual([
      [{ modelIds: ["a/one", "gone"] }],
      [{ modelIds: ["b/two"] }],
    ]);
  });

  it("shares running reads of the same model", async () => {
    const { logic, listModels } = setupSettingsBackgroundLogic({ models });

    const [first, second] = await Promise.all([
      logic.fetchOpenRouterModels(["a/one"]),
      logic.fetchOpenRouterModels(["a/one", "b/two"]),
    ]);

    expect(ids(first)).toEqual(["a/one"]);
    expect(ids(second)).toEqual(["a/one", "b/two"]);
    expect(listModels.mock.calls).toEqual([
      [{ modelIds: ["a/one"] }],
      [{ modelIds: ["b/two"] }],
    ]);
  });

  it("reads the full list once and answers model reads from it", async () => {
    const { logic, listModels } = setupSettingsBackgroundLogic({ models });

    const [all, some] = await Promise.all([
      logic.fetchOpenRouterModels(),
      logic.fetchOpenRouterModels(["c/three", "gone"]),
    ]);
    await logic.fetchOpenRouterModels([]);
    await logic.fetchOpenRouterModels(["a/one"]);

    expect(ids(all)).toEqual(ids(models));
    expect(ids(some)).toEqual(["c/three"]);
    expect(listModels).toHaveBeenCalledTimes(1);
  });

  it("reads the tool-capable list without the cache", async () => {
    const { logic, listModels } = setupSettingsBackgroundLogic({ models });

    await logic.fetchOpenRouterModels(["a/one"], { requireTools: true });
    await logic.fetchOpenRouterModels([], { requireTools: true });
    await logic.fetchOpenRouterModels(["a/one"]);

    expect(listModels.mock.calls).toEqual([
      [{ modelIds: ["a/one"], requireTools: true }],
      [{ modelIds: undefined, requireTools: true }],
      [{ modelIds: ["a/one"] }],
    ]);
  });

  it("reads the models again after five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { logic, listModels } = setupSettingsBackgroundLogic({ models });
      await logic.fetchOpenRouterModels();
      vi.advanceTimersByTime(5 * 60 * 1000 - 1);
      await logic.fetchOpenRouterModels();
      expect(listModels).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      await logic.fetchOpenRouterModels();
      expect(listModels).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the models again after a refresh", async () => {
    const { logic, calls } = setupSettingsBackgroundLogic({
      models: [model("a/one")],
      refreshedModels: models,
    });
    expect(ids(await logic.fetchOpenRouterModels())).toEqual(["a/one"]);

    await logic.refreshOpenRouterModels();

    expect(ids(await logic.fetchOpenRouterModels())).toEqual(ids(models));
    expect(calls).toEqual([
      'function refresh-openrouter-models {"onlyIfMissing":false}',
    ]);
  });

  it("has a missing list filled when the picker first needs it", async () => {
    const { logic, calls } = setupSettingsBackgroundLogic({
      refreshedModels: models,
    });
    const read = () =>
      logic.fetchOpenRouterModels(undefined, { requireTools: true });

    expect(ids(await read())).toEqual(ids(models));
    expect(ids(await read())).toEqual(ids(models));
    expect(calls).toEqual([
      'function refresh-openrouter-models {"onlyIfMissing":true}',
    ]);
  });

  it("shows an empty list when no OpenRouter key exists", async () => {
    const { logic } = setupSettingsBackgroundLogic();
    expect(
      await logic.fetchOpenRouterModels(undefined, { requireTools: true }),
    ).toEqual([]);
  });

  it("reads again after a failed read", async () => {
    const { logic, listModels } = setupSettingsBackgroundLogic({ models });
    listModels
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));

    await expect(logic.fetchOpenRouterModels(["a/one"])).rejects.toThrow();
    await expect(logic.fetchOpenRouterModels()).rejects.toThrow();

    expect(ids(await logic.fetchOpenRouterModels(["a/one"]))).toEqual([
      "a/one",
    ]);
    expect(ids(await logic.fetchOpenRouterModels())).toEqual(ids(models));
  });
});
