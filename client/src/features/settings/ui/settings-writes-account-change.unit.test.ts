import { Effect } from "effect";
import { expect, it } from "vitest";
import {
  hydrateUserSettingsFromStorage,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { XDeveloperCredentialStatus } from "@app/common/features/twitter/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SettingsLogic } from "./logic";
import {
  SettingsViewLogic,
  type SettingsViewLogicDependencies,
} from "./settings-view-logic";

const savedCredential: XDeveloperCredentialStatus = {
  configured: true,
  valid: true,
  fieldHints: {
    apiKey: "abc",
    apiKeySecret: "def",
    accessToken: "ghi",
    accessTokenSecret: "jkl",
    bearerToken: null,
    clientId: null,
    clientSecret: null,
  },
  validatedAt: "2026-12-01T00:00:00.000Z",
  invalidatedAt: null,
  errorMessage: null,
};

/** The settings page of the first of two accounts. */
async function openSettings() {
  const app = await setupSharedReadApp();
  const { sql, storage, cloud, holdNext, bgModules, globalLogic } = app;
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  const uiCapabilities = createAppUICapabilities();
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SettingsLogic({
        services: app.uiServices,
        bgModules,
        globalLogic,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities,
          userProfileImageService: {
            convertImage: async ({ file }) => file,
            readFileAsBase64: async () => "",
          },
        },
      }),
  );
  failures.length = 0;
  const viewLogic = new SettingsViewLogic({
    bgModules,
    initialInputs: {
      settingsLogic: logic,
    } as Partial<SettingsViewLogicDependencies> as SettingsViewLogicDependencies,
  });
  /** What a deletion does to the extension and the open page. */
  const leftBehind: string[] = [];
  app.webExtAPIs.management.uninstallSelf = async () => {
    leftBehind.push("extension removed");
  };
  // Each app has its own window.
  window.location.assign = (url) => void leftBehind.push(`opened ${url}`);
  return {
    logic,
    viewLogic,
    leftBehind,
    startDeletion: () => {
      const calls = holdCloudCalls(cloud, "delete-user-account");
      logic.showDeleteAccountConfirmation();
      logic.setDeleteAccountConfirmationText("Delete");
      return { calls, deletion: logic.confirmDeleteAccount() };
    },
    failures,
    uiCapabilities,
    holdCalls: (name: string) =>
      holdCloudCalls<{ action: string }>(cloud, name),
    holdNextSave: () => {
      storage.user.clearUserCache();
      return holdNext("user_profiles");
    },
    storeSettings: async (settings: typeof SETTINGS_CONFIG) => {
      await sql.query(
        "update public.user_profiles set settings=$2 where id=$1",
        [
          app.secondUser.id,
          JSON.stringify(serializeUserSettingsForStorage(settings)),
        ],
      );
      storage.user.clearUserCache();
    },
    /** Only the page can then load the settings of the next account. */
    stopGlobalSettings: () => globalLogic.plugins.settings.cleanup(),
    /** The session changes before the page gets the new account. */
    switchSession: () => app.switchTo(app.second),
    signInSecond: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    loadGlobalSettings: () => globalLogic.plugins.settings.loadSettings(),
    /** The profile has settings, so the provider accounts load on request. */
    signInSecondWithSettings: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser({
        ...app.secondUser,
        settings: structuredClone(SETTINGS_CONFIG),
      });
      await globalLogic.plugins.settings.loadSettings();
    },
    connectionsLoadState: () =>
      globalLogic.plugins.settings.state.aiProviderConnectionsLoadState,
    firstSettings: () => storage.user.getCurrentUserSettings(app.firstUser.id),
    connectXSync: async () => {
      const actions: string[] = [];
      cloud.setMockResponse(
        "manage-x-sync",
        async ({ action }: { action: string }) => {
          actions.push(action);
          return { status: { connected: true } };
        },
      );
      await logic.connectXSyncWithOwnKeys();
      actions.length = 0;
      return actions;
    },
    storedSettings: async (account: "firstUser" | "secondUser") => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id=$1",
        [app[account].id],
      );
      return rows[0].settings;
    },
    storedMcpApiKey: async () => {
      const { rows } = await sql.query<{ key: string | null }>(
        "select settings->'mcpServer'->>'apiKey' as key from public.user_profiles where id=$1",
        [app.secondUser.id],
      );
      return rows[0].key;
    },
    storedMasterPrompt: async (account: "firstUser" | "secondUser") => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id=$1",
        [app[account].id],
      );
      return hydrateUserSettingsFromStorage(rows[0].settings).aiChat.config
        .masterPrompt;
    },
  };
}

it("does not store a queued setting for the next account", async () => {
  const page = await openSettings();
  const before = await page.storedMasterPrompt("secondUser");
  const save = page.holdNextSave();
  const first = page.logic.setAIChatMasterPrompt("Answer in one line.");
  const queued = page.logic.setAIChatMasterPrompt("Answer in Dutch.");
  await save.reached;

  await page.signInSecond();
  save.release();
  await Promise.allSettled([first, queued]);

  expect(await page.storedMasterPrompt("secondUser")).toBe(before);
  expect(await page.storedMasterPrompt("firstUser")).not.toBe(
    "Answer in Dutch.",
  );
  expect(page.failures).toContain("settings-earlier-account-failed");
}, 30000);

it("does not show the next account the settings of a late key save", async () => {
  const page = await openSettings();
  const shownPrompt = () =>
    page.logic.state.settingsForSettingsRoute?.aiChat.config.masterPrompt;
  await page.logic.setAIChatMasterPrompt("First account");
  const settings = await page.firstSettings();
  expect(settings?.aiChat.config.masterPrompt).toBe("First account");
  const secondSettings = structuredClone(SETTINGS_CONFIG);
  secondSettings.aiChat.config.masterPrompt = "Second account";
  await page.storeSettings(secondSettings);
  const calls = page.holdCalls("manage-openrouter-key");
  const save = page.logic.setAIChatOpenRouterApiKey("sk-or-first");
  const { reply } = await calls.next();

  await page.signInSecond();
  await expect.poll(shownPrompt).toBe("Second account");
  reply.resolve({ settings });
  await save;

  expect(shownPrompt()).toBe("Second account");
  expect(page.failures).toEqual([]);
}, 30000);

it("reports a late key failure and does not show it to the next account", async () => {
  const page = await openSettings();
  const calls = page.holdCalls("manage-openrouter-key");
  const save = page.logic.setAIChatOpenRouterApiKey("sk-or-first");
  const { reply } = await calls.next();

  await page.signInSecond();
  reply.reject(new Error("The key is not valid"));
  await save;

  expect(page.logic.state.openRouterKeyError).toBeNull();
  expect(page.failures).toEqual(["settings-earlier-account-failed"]);
}, 30000);

it("does not show the next account the X credentials of the previous one", async () => {
  const page = await openSettings();
  const calls = page.holdCalls("manage-x-developer-credentials");
  const read = page.logic.refreshXDeveloperCredentialStatus();
  const { reply } = await calls.next();

  await page.signInSecond();
  const shown = page.logic.state.xDeveloperCredentialStatus;
  reply.resolve({ credential: savedCredential });
  await read;

  expect(page.logic.state.xDeveloperCredentialStatus).toBe(shown);
}, 30000);

it("does not show the next account a failed X credential read", async () => {
  const page = await openSettings();
  const calls = page.holdCalls("manage-x-developer-credentials");
  const read = page.logic.refreshXDeveloperCredentialStatus();
  const { reply } = await calls.next();

  await page.signInSecond();
  reply.reject(new Error("offline"));
  await read;

  expect(page.logic.state.xDeveloperCredentialError).toBeNull();
  expect(page.failures).toEqual(["settings-earlier-account-failed"]);
}, 30000);

it("does not replace the MCP key of an account that signs in first", async () => {
  const page = await openSettings();
  const before = await page.storedMcpApiKey();

  await page.switchSession();
  await page.logic.generateMcpApiKey();

  expect(await page.storedMcpApiKey()).toBe(before);
  expect(page.logic.state.revealedMcpApiKey).toBeNull();
  expect(page.failures).toEqual(["settings-generate-mcp-key"]);
}, 30000);

it("reports a purchase restore that fails after another account signs in", async () => {
  const page = await openSettings();
  const bridge = Promise.withResolvers<never>();
  page.uiCapabilities.entitlements.requestRestorePurchase = () =>
    bridge.promise;
  const restore = page.logic.restorePurchase();

  await page.signInSecond();
  bridge.reject(new Error("The store is not available"));
  await restore;

  expect(page.logic.state.restorePurchaseResult).toBeNull();
  expect(page.logic.state.restorePurchaseError).toBeNull();
  expect(page.failures).toEqual(["settings-restore-purchase"]);
}, 30000);

it("reports a Kindle sync once that fails after another account signs in", async () => {
  const page = await openSettings();
  const bridge = Promise.withResolvers<never>();
  const { kindleImport } = page.uiCapabilities;
  const { forceSync } = kindleImport;
  kindleImport.forceSync = (params) =>
    forceSync({
      ...params,
      bridgeService: {
        ...params.bridgeService,
        canUseDirectExtensionRuntime: () => false,
        sendForceSyncCommand: () =>
          Effect.tryPromise({
            try: () => bridge.promise,
            catch: (error) => error as Error,
          }),
      },
    });
  const sync = page.logic.manualSyncKindleImport();

  await page.signInSecond();
  bridge.reject(new Error("Amazon is not available"));
  await sync;

  expect(page.logic.state.kindleManualSyncError).toBeNull();
  expect(page.failures).toEqual(["kindle-import:force-sync"]);
}, 30000);

it.each<[string, (logic: SettingsLogic) => Promise<void>]>([
  ["setting", (logic) => logic.setSidebarTriggerPosition("top")],
  ["default color", (logic) => logic.setDefaultHighlightColor("3")],
  ["highlight color", (logic) => logic.saveHighlightColor("3", "#333333")],
])(
  "does not store a queued %s change for the next account",
  async (_, change) => {
    const page = await openSettings();
    const before = await page.storedSettings("secondUser");
    const save = page.holdNextSave();
    const first = page.logic.setSettingEnabled(
      SETTINGS_CONFIG.shortcuts.id,
      false,
    );
    const queued = change(page.logic);
    await save.reached;

    await page.signInSecond();
    save.release();
    await Promise.allSettled([first, queued]);

    expect(await page.storedSettings("secondUser")).toEqual(before);
    expect(page.failures).toContain("settings-earlier-account-failed");
  },
  30000,
);

it("does not store the settings of the previous account with a change of the next one", async () => {
  const page = await openSettings();
  await page.logic.setAIChatMasterPrompt("Answer in one line.");
  const before = await page.storedMasterPrompt("secondUser");

  await page.signInSecond();
  await page.logic.setSidebarTriggerPosition("top");

  expect(await page.storedMasterPrompt("secondUser")).toBe(before);
  const stored = hydrateUserSettingsFromStorage(
    await page.storedSettings("secondUser"),
  );
  expect(
    stored.inpageUi.find(({ id }) => id === "sidebarTrigger")?.localConfig,
  ).toMatchObject({ position: "top" });
}, 30000);

/** Settings that differ from the defaults in each field with more parts. */
function customSettings() {
  const settings = structuredClone(SETTINGS_CONFIG);
  settings.xIntegration.config.enabledSaveTypes = ["like"];
  settings.highlightColors.config.colors[2].value = "#123456";
  settings.shortcuts.actions[0].config.shortcut = ["Alt", "9"];
  return settings;
}

it("keeps the stored settings of an account when a change comes before their load", async () => {
  const page = await openSettings();
  const settings = customSettings();
  await page.storeSettings(settings);
  const [action] = settings.shortcuts.actions;

  await page.signInSecond();
  expect(page.logic.state.settingsForSettingsRoute).toBeUndefined();
  await Promise.all([
    page.logic.setXIntegrationSaveTypeEnabled("bookmark", true),
    page.logic.setHighlightColor("3", "#333333"),
    page.logic.saveHighlightColor("3", "#333333"),
    page.logic.setShortcutActionEnabled(action.id, false),
  ]);

  const stored = hydrateUserSettingsFromStorage(
    await page.storedSettings("secondUser"),
  );
  expect(stored.xIntegration.config.enabledSaveTypes.toSorted()).toEqual([
    "bookmark",
    "like",
  ]);
  expect(stored.highlightColors.config.colors[2].value).toBe("#123456");
  expect(stored.highlightColors.config.colors[3].value).toBe("#333333");
  expect(stored.shortcuts.actions[0].config).toEqual({
    ...action.config,
    enabled: false,
  });
  expect(page.failures).toEqual([]);
}, 30000);

it("stores a change when the page closes during the load of the settings", async () => {
  const page = await openSettings();
  await page.storeSettings(customSettings());
  await page.stopGlobalSettings();
  await page.signInSecond();
  const change = page.logic.setXIntegrationSaveTypeEnabled("bookmark", true);

  await page.logic.cleanup();
  await change;

  const stored = hydrateUserSettingsFromStorage(
    await page.storedSettings("secondUser"),
  );
  expect(page.logic.state.settingsForSettingsRoute).toBeUndefined();
  expect(stored.xIntegration.config.enabledSaveTypes.toSorted()).toEqual([
    "bookmark",
    "like",
  ]);
  expect(page.failures).toEqual([]);
}, 30000);

it("does not store a change for an account whose session starts first", async () => {
  const page = await openSettings();
  const before = await page.storedSettings("secondUser");

  await page.switchSession();
  await page.logic.setSidebarTriggerPosition("top");

  expect(await page.storedSettings("secondUser")).toEqual(before);
}, 30000);

it("does not show the next account a setting that fails late", async () => {
  const page = await openSettings();
  const save = page.holdNextSave();
  const failed = page.logic.setSidebarTriggerPosition("top");
  await save.reached;

  await page.signInSecond();
  save.fail(new Error("offline"));
  await failed;

  expect(page.logic.state.settingsMutationError).toBeNull();
  expect(page.failures).toEqual(["settings-update-failed"]);
}, 30000);

it("does not tell X sync of the next account about a late change", async () => {
  const page = await openSettings();
  const actions = await page.connectXSync();
  const save = page.holdNextSave();
  const change = page.logic.setXIntegrationSaveTypeEnabled("like", false);
  await save.reached;

  await page.signInSecond();
  save.release();
  await change;

  expect(actions).not.toContain("settings-changed");
}, 30000);

it("does not show the next account the MCP key of the previous one", async () => {
  const page = await openSettings();
  await page.logic.generateMcpApiKey();
  const { revealedMcpApiKey } = page.logic.state;
  expect(revealedMcpApiKey).not.toBeNull();

  await page.signInSecond();

  expect(page.logic.state.revealedMcpApiKey).toBeNull();
  await expect
    .poll(() => page.logic.state.settingsForSettingsRoute)
    .toBeDefined();
  expect(
    page.logic.state.settingsForSettingsRoute?.mcpServer.config.apiKey,
  ).not.toBe(revealedMcpApiKey);
}, 30000);

it("loads the AI provider accounts of the next account", async () => {
  const page = await openSettings();

  await page.loadGlobalSettings();
  await expect.poll(page.connectionsLoadState).toBe("success");

  await page.signInSecondWithSettings();

  await expect.poll(page.connectionsLoadState).toBe("success");
}, 30000);

it("closes the provider dialog of the previous account", async () => {
  const page = await openSettings();
  page.logic.openAiProviderConnection();

  await page.signInSecond();

  expect(page.logic.state.aiProviderConnectionDialog).toBeNull();
}, 30000);

it("shows and reports a failed removal of the OpenRouter key one time", async () => {
  const page = await openSettings();
  const calls = page.holdCalls("manage-openrouter-key");
  const key = { provider: "openrouter", id: "key-1" };
  page.viewLogic.removeAiProviderConnection(key);
  const { reply } = await calls.next();

  reply.reject(new Error("The key could not be removed"));

  await expect
    .poll(() => page.logic.state.aiConnectionErrors)
    .toEqual({ "key-1": "Could not remove the OpenRouter key. Try again." });
  expect(page.failures).toEqual(["settings-openrouter-key-removal-failed"]);

  page.viewLogic.removeAiProviderConnection(key);
  const next = await calls.next(1);
  next.reply.resolve({ settings: await page.firstSettings() });
  await expect
    .poll(() => page.logic.state.updateOpenRouterKeyState)
    .toBe("success");
  expect(page.logic.state.aiConnectionErrors).toEqual({});
}, 30000);

it("removes the extension and opens the sign-in page after a deletion", async () => {
  const page = await openSettings();
  const { calls, deletion } = page.startDeletion();
  (await calls.next()).reply.resolve({});
  await deletion;

  expect(page.leftBehind).toEqual([
    "extension removed",
    expect.stringMatching(/^opened .*\/auth$/),
  ]);
}, 30000);

it("keeps the extension and the page of an account that signs in during a deletion", async () => {
  const page = await openSettings();
  const { calls, deletion } = page.startDeletion();
  const { reply } = await calls.next();

  await page.signInSecond();
  expect(page.logic.state).toMatchObject({
    showDeleteAccountConfirmation: false,
    deleteAccountConfirmationText: "",
    deleteAccountState: "pristine",
  });
  reply.resolve({});
  await deletion;

  expect(page.leftBehind).toEqual([]);
  expect(page.failures).toEqual([]);
}, 30000);

it("reports a failed deletion and does not show it to the next account", async () => {
  const page = await openSettings();
  const { calls, deletion } = page.startDeletion();
  const { reply } = await calls.next();

  await page.signInSecond();
  reply.reject(new Error("offline"));
  await deletion;

  expect(page.logic.state.deleteAccountError).toBeNull();
  expect(page.leftBehind).toEqual([]);
  expect(page.failures).toEqual(["settings-delete-account"]);
}, 30000);

it("does not delete an account whose session starts before the page shows it", async () => {
  const page = await openSettings();
  await page.switchSession();
  const { calls, deletion } = page.startDeletion();
  await deletion;

  expect(calls.calls).toEqual([]);
  expect(page.leftBehind).toEqual([]);
  expect(page.logic.state.deleteAccountError).toBe(
    "Your account changed. Check which account is signed in, then try again.",
  );
}, 30000);
