import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  createSettingsLogic,
  defaultSettings,
  settled,
} from "./test-settings-logic";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SettingsLogic keys and credentials", () => {
  it("saves, keeps and removes the OpenRouter key", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    const withKey = defaultSettings();
    withKey.aiChat.config.openRouterApiKeyStatus = {
      valid: true,
      maskedKey: "sk-...abcd",
    };
    globalLogic.plugins.settings.state.settings = withKey;
    await logic.initialize();
    await logic.setAIChatOpenRouterApiKey(" sk-...abcd ");
    expect(bgModules.settings.saveOpenRouterApiKey).not.toHaveBeenCalled();
    expect(logic.state.showSavedMessage).toBe(true);
    const saved = defaultSettings();
    saved.aiChat.config.masterPrompt = "saved";
    bgModules.settings.saveOpenRouterApiKey.mockResolvedValueOnce(saved);
    await logic.setAIChatOpenRouterApiKey(" sk-new ");
    expect(bgModules.settings.saveOpenRouterApiKey).toHaveBeenCalledWith(
      "sk-new",
      expect.anything(),
    );
    expect(logic.state.settingsForSettingsRoute).toBe(saved);
    await logic.setAIChatOpenRouterApiKey("  ");
    expect(bgModules.settings.removeOpenRouterApiKey).toHaveBeenCalledTimes(1);
    bgModules.settings.saveOpenRouterApiKey.mockRejectedValueOnce(
      new Error("invalid key"),
    );
    await expect(logic.setAIChatOpenRouterApiKey("bad")).rejects.toThrow(
      "invalid key",
    );
    expect(logic.state.openRouterKeyError).toBe("invalid key");
    expect(logic.state.updateOpenRouterKeyState).toBe("error");
    await logic.removeAIChatOpenRouterApiKey("openrouter");
    expect(bgModules.settings.removeOpenRouterApiKey).toHaveBeenCalledTimes(2);
    expect(logic.state.openRouterKeyError).toBeNull();
  });

  it("saves and removes the X developer credentials", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const credentials = {
      consumerKey: "a",
      consumerSecret: "b",
      accessToken: "c",
      accessTokenSecret: "d",
    } as never;
    await logic.saveXDeveloperCredentials(credentials);
    expect(bgModules.settings.saveXDeveloperCredentials).toHaveBeenCalledWith(
      credentials,
      expect.anything(),
    );
    expect(logic.state.xDeveloperCredentialStatus).toEqual({
      configured: true,
    });
    const failure = new Error("save failed");
    bgModules.settings.saveXDeveloperCredentials.mockRejectedValueOnce(failure);
    await logic.saveXDeveloperCredentials(credentials);
    expect(logic.state.xDeveloperCredentialError).toBe("save failed");
    expect(bgModules.errorHandling.events.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: {
        context: "x-developer-credentials-save-failed",
        errorClass: "yellow",
      },
    });
    await logic.removeXDeveloperCredentials();
    expect(logic.state.xDeveloperCredentialStatus).toEqual({
      configured: false,
    });
    bgModules.settings.removeXDeveloperCredentials.mockRejectedValueOnce(
      new Error("remove failed"),
    );
    await expect(logic.removeXDeveloperCredentials()).rejects.toThrow(
      "remove failed",
    );
    expect(logic.state.xDeveloperCredentialError).toBe("remove failed");
    bgModules.settings.getXDeveloperCredentialStatus.mockRejectedValueOnce(
      new Error("status failed"),
    );
    await expect(logic.refreshXDeveloperCredentialStatus()).rejects.toThrow(
      "status failed",
    );
    expect(logic.state.xDeveloperCredentialError).toBe("status failed");
  });
});

describe("SettingsLogic X sync", () => {
  it("finishes a returning connect and runs the sync actions", async () => {
    const { logic, bgModules } = createSettingsLogic();
    bgModules.auth.consumeXSyncConnectProviderToken.mockResolvedValueOnce({
      providerToken: "x-token",
      providerRefreshToken: "x-refresh",
    });
    bgModules.settings.manageXSync.mockResolvedValueOnce({
      status: { connected: true },
      estimate: { posts: 3 },
    } as never);
    await logic.initialize();
    expect(
      bgModules.auth.consumeXSyncConnectProviderToken,
    ).toHaveBeenCalledWith({ userId: "user-1" });
    expect(bgModules.settings.manageXSync).toHaveBeenCalledWith(
      {
        action: "connect",
        providerToken: "x-token",
        providerRefreshToken: "x-refresh",
      },
      expect.anything(),
    );
    expect(logic.state.xSyncStatus).toEqual({ connected: true });
    expect(logic.state.xSyncEstimate).toEqual({ posts: 3 });

    await logic.connectXSyncWithOwnKeys();
    await logic.disconnectXSync();
    await logic.loadXSyncImportEstimate();
    await logic.startXSyncImport(["likes"] as never);
    expect(
      bgModules.settings.manageXSync.mock.calls.slice(1).map((call) => call[0]),
    ).toEqual([
      { action: "connect-own-keys" },
      { action: "disconnect" },
      { action: "get-import-estimate" },
      { action: "start-import", feeds: ["likes"] },
    ]);
    expect(logic.state.xSyncEstimate).toEqual({ posts: 3 });
    bgModules.settings.manageXSync.mockRejectedValueOnce(new Error("x down"));
    await expect(logic.disconnectXSync()).resolves.toBeUndefined();
    expect(logic.state.xSyncState).toBe("error");
  });

  it("keeps the missing refresh token message after the status read and starts a new connect", async () => {
    vi.stubGlobal("window", {
      location: { href: "https://memex.example/settings?page=x" },
    });
    const { logic, bgModules } = createSettingsLogic();
    bgModules.auth.consumeXSyncConnectProviderToken.mockResolvedValueOnce({
      providerToken: "x-token",
    });
    await logic.initialize();
    expect(logic.state.xSyncError).toBe(
      "X did not return a refresh token, so sync could not be connected.",
    );
    expect(bgModules.settings.manageXSync).toHaveBeenCalledWith(
      { action: "status" },
      expect.anything(),
      { signal: expect.any(AbortSignal) },
    );
    await logic.connectXSync();
    expect(bgModules.auth.startXSyncConnect).toHaveBeenCalledWith({
      userId: "user-1",
    });
    const [provider, options] = bgModules.auth.linkOAuthIdentity.mock
      .calls[0] as unknown as [string, { scopes: string; redirectTo: string }];
    expect(provider).toBe("twitter");
    const redirect = new URL(options.redirectTo);
    expect(redirect.searchParams.get("page")).toBe("x");
    expect(redirect.searchParams.get("xSyncConnect")).toBe("1");
    expect(redirect.searchParams.get("xSyncConnectId")).toBe("connect-1");
  });
});

describe("SettingsLogic account actions", () => {
  it("deletes the account after the typed confirmation and finishes the cleanup steps", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    const { logic, bgModules, services } = createSettingsLogic();
    await logic.initialize();
    logic.showDeleteAccountConfirmation();
    expect(logic.state.showDeleteAccountConfirmation).toBe(true);
    await logic.deleteAccount();
    expect(bgModules.auth.deleteAccount).not.toHaveBeenCalled();
    logic.setDeleteAccountConfirmationText("Delete");
    bgModules.settings.uninstallSelf.mockRejectedValueOnce(
      new Error("no extension"),
    );
    await logic.confirmDeleteAccount();
    expect(bgModules.auth.deleteAccount).toHaveBeenCalled();
    expect(services.logger.warn).toHaveBeenCalledWith(
      "Extension self-uninstall failed",
      { error: new Error("no extension") },
    );
    expect(bgModules.settings.clearLocalAuthToken).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith(expect.stringMatching(/\/auth$/));

    const failure = new Error("delete failed");
    bgModules.auth.deleteAccount.mockRejectedValueOnce(failure);
    await logic.confirmDeleteAccount();
    expect(logic.state.deleteAccountState).toBe("error");
    expect(assign).toHaveBeenCalledTimes(1);
    expect(bgModules.errorHandling.events.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: { context: "settings-delete-account", errorClass: "yellow" },
    });
  });

  it("closes the confirmation with Escape unless the deletion runs", async () => {
    const { logic } = createSettingsLogic();
    await logic.initialize();
    logic.showDeleteAccountConfirmation();
    logic.setDeleteAccountConfirmationText("Del");
    const event = {
      key: "Escape",
      defaultPrevented: false,
      nativeEvent: { isComposing: false },
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
    };
    logic.handleDeleteAccountConfirmationKeyDown({
      ...event,
      nativeEvent: { isComposing: true },
    });
    expect(logic.state.showDeleteAccountConfirmation).toBe(true);
    logic.handleDeleteAccountConfirmationKeyDown(event);
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(logic.state.showDeleteAccountConfirmation).toBe(false);
    expect(logic.state.deleteAccountConfirmationText).toBe("");
    const input = { focus: vi.fn() };
    logic.focusDeleteAccountConfirmationInput(input as never);
    expect(input.focus).toHaveBeenCalled();
  });

  it("generates an MCP key and shows it once", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    await logic.generateMcpApiKey();
    expect(logic.state.revealedMcpApiKey).toBe("mcp-new-key");
    expect(logic.state.settingsForSettingsRoute?.mcpServer.config.apiKey).toBe(
      "mcp-new-key",
    );
    expect(bgModules.settings.getSensitiveSettingHints).toHaveBeenCalledTimes(
      2,
    );
    const failure = new Error("key failed");
    bgModules.settings.generateMcpApiKey.mockRejectedValueOnce(failure);
    await logic.generateMcpApiKey();
    expect(logic.state.generateMcpApiKeyState).toBe("error");
    expect(bgModules.errorHandling.events.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: { context: "settings-generate-mcp-key", errorClass: "yellow" },
    });
  });

  it("syncs or sets up the Kindle import", async () => {
    const { logic, bgModules, services, uiCapabilities } =
      createSettingsLogic();
    await logic.initialize();
    logic.syncOrSetUpKindleImport(true);
    await vi.waitFor(() =>
      expect(uiCapabilities.kindleImport.forceSync).toHaveBeenCalledWith({
        bgModules,
        bridgeService: services.kindleImportBridge,
      }),
    );
    uiCapabilities.kindleImport.forceSync.mockResolvedValueOnce(
      "1 Kindle highlight has no matching book",
    );
    await logic.manualSyncKindleImport();
    expect(logic.state.kindleManualSyncNotice).toBe(
      "1 Kindle highlight has no matching book",
    );
    await logic.manualSyncKindleImport();
    expect(logic.state.kindleManualSyncNotice).toBeNull();
    logic.syncOrSetUpKindleImport(false);
    await vi.waitFor(() =>
      expect(uiCapabilities.kindleImport.startLoginFlow).toHaveBeenCalledWith({
        bgModules,
        bridgeService: services.kindleImportBridge,
        marketplaceDomain:
          defaultSettings().kindleImport.config.marketplaceDomain ?? undefined,
        syncsPerDay: defaultSettings().kindleImport.config.syncsPerDay,
      }),
    );
    uiCapabilities.kindleImport.forceSync.mockRejectedValueOnce("odd");
    await logic.manualSyncKindleImport();
    expect(logic.state.kindleManualSyncError).toBe(
      "Failed to sync Kindle highlights",
    );
    uiCapabilities.kindleImport.startLoginFlow.mockRejectedValueOnce(
      new Error("login failed"),
    );
    await logic.setUpKindleImport();
    expect(logic.state.kindleManualSyncError).toBe("login failed");
  });

  it("restores a purchase and shows a failed restore", async () => {
    const { logic, bgModules, uiCapabilities } = createSettingsLogic();
    await logic.initialize();
    await logic.restorePurchase();
    expect(
      uiCapabilities.entitlements.requestRestorePurchase,
    ).toHaveBeenCalledWith({
      source: "settings-credits-restore",
    });
    expect(logic.state.restorePurchaseResult).toEqual({
      requestId: "restore-1",
      source: "settings-credits-restore",
      outcome: "restored",
    });
    expect(logic.state.restorePurchaseState).toBe("success");
    bgModules.entitlements.restoreIOSPurchase.mockResolvedValueOnce({
      outcome: "error",
      error: "No purchase",
    } as never);
    await logic.restorePurchase();
    expect(logic.state.restorePurchaseState).toBe("error");
    expect(logic.state.restorePurchaseError).toBe("No purchase");
    uiCapabilities.entitlements.requestRestorePurchase.mockRejectedValueOnce(
      new Error("bridge"),
    );
    await logic.restorePurchase();
    expect(logic.state.restorePurchaseResult).toEqual({
      requestId: "restore-purchase-error",
      source: "settings-credits-restore",
      outcome: "error",
      error: "bridge",
    });
  });

  it("opens the billing portal in a new window and closes it on failure", async () => {
    const portal = {
      opener: {},
      close: vi.fn(),
      location: { replace: vi.fn() },
    };
    const open = vi.fn(() => portal);
    vi.stubGlobal("window", { open });
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    await logic.openBillingPortal();
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(portal.opener).toBeNull();
    expect(portal.location.replace).toHaveBeenCalledWith(
      "https://billing.example/portal",
    );
    bgModules.entitlements.createBillingPortal.mockRejectedValueOnce(
      new Error("portal failed"),
    );
    await logic.openBillingPortal();
    expect(portal.close).toHaveBeenCalled();
    expect(logic.state.billingPortalState).toBe("error");
  });

  it("checks the instance admin access for a new context", async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ state: "idle" }),
    }));
    vi.stubGlobal("fetch", fetch);
    const context = { publicOrigin: "https://memex.example", userId: "u1" };
    const { logic, bgModules, deps } = createSettingsLogic({
      inputs: { instanceAdminContext: context },
    });
    await logic.initialize();
    expect(logic.state.instanceAdminAccess).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/memex\.example\//),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer access-token",
        }),
      }),
    );
    bgModules.auth.refreshIdToken.mockRejectedValueOnce(
      new Error("signed out"),
    );
    logic.receiveInputs({
      ...deps.initialInputs,
      instanceAdminContext: { ...context, userId: "u2" },
    } as never);
    await vi.waitFor(() =>
      expect(logic.state.instanceAdminAccessError).toBe(true),
    );
    expect(logic.state.instanceAdminAccess).toBe(false);
  });

  it("gives no admin answer before the account is known", async () => {
    const answer = vi.fn(async () => ({
      ok: true,
      json: async () => ({ state: "idle" }),
    }));
    vi.stubGlobal("fetch", answer);
    const { logic, deps } = createSettingsLogic();
    await logic.initialize();
    expect(logic.state.instanceAdminAccess).toBeNull();

    logic.receiveInputs({
      ...deps.initialInputs,
      instanceAdminContext: {
        publicOrigin: "https://memex.example",
        userId: "u1",
      },
    } as never);
    expect(logic.state.instanceAdminAccess).toBeNull();
    await vi.waitFor(() => expect(logic.state.instanceAdminAccess).toBe(true));
  });

  it("listens to the new UI events after the events input changes", async () => {
    const { logic, deps, events } = createSettingsLogic();
    await logic.initialize();
    const nextEvents = new EventEmitter<ExtUIEvent>();
    logic.receiveInputs({ ...deps.initialInputs, events: nextEvents } as never);
    await events.emit({
      type: "updateSettingsSearchQuery",
      searchQuery: "old",
    } as never);
    expect(logic.state.searchLinkQuery).toBeNull();
    await nextEvents.emit({
      type: "updateSettingsSearchQuery",
      searchQuery: "new",
    } as never);
    expect(logic.state.searchLinkQuery).toBe("new");
  });

  it("shows no saved message after cleanup and reports a failed entitlement refresh", async () => {
    const { logic, globalLogic, services } = createSettingsLogic();
    const failure = new Error("entitlements failed");
    globalLogic.refreshEntitlementsOnce.mockRejectedValueOnce(failure);
    await logic.initialize();
    expect(logic.state.entitlementsRefreshState).toBe("error");
    expect(services.logger.error).toHaveBeenCalledWith(
      "Failed to refresh entitlements for settings",
      { error: failure },
    );
    await logic.cleanup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    logic.showSavedMessage();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    expect(logic.state.showSavedMessage).toBe(false);
  });
});
