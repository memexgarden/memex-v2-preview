import { expect, it } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { getImportBridgeDeps } from "@/features/core/live/services/content-script/import-bridge-deps";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { KindleImportBridgeService } from "@/features/kindle-import/services/kindle-import-bridge-service";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import { SettingsLogic } from "./logic";

async function openSettings({ isExtensionPage = false } = {}) {
  const app = await setupSharedReadApp();
  const { sql, first, storage, holdNext, bgModules, globalLogic } = app;
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SettingsLogic({
        services: {
          ...app.uiServices,
          ...(isExtensionPage && {
            kindleImportBridge: new KindleImportBridgeService(
              getImportBridgeDeps(
                new WebExtensionService({
                  runtime: { ...app.webExtAPIs.runtime, id: "memex" },
                }),
              ),
            ),
          }),
        },
        bgModules,
        globalLogic,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          userProfileImageService: {
            convertImage: async ({ file }) => file,
            readFileAsBase64: async () => "",
          },
        },
      }),
  );
  failures.length = 0;
  return {
    ...app,
    logic,
    failures,
    /** Holds the first request of the next save, which comes before its write. */
    holdNextSave: () => {
      storage.user.clearUserCache();
      return holdNext("user_profiles");
    },
    storedSettings: async () => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id=$1",
        [first.user.id],
      );
      return hydrateUserSettingsFromStorage(rows[0].settings);
    },
  };
}

it("stores the queued setting after the page closes and reports the failed one once", async () => {
  const page = await openSettings();
  const save = page.holdNextSave();
  const failed = page.logic.setSettingEnabled(
    SETTINGS_CONFIG.shortcuts.id,
    false,
  );
  const queued = page.logic.setSidebarTriggerPosition("top");
  await save.reached;

  const closed = page.logic.cleanup();
  save.fail(new Error("offline"));
  await Promise.all([failed, queued, closed]);

  expect(page.failures).toEqual(["settings-update-failed"]);
  const stored = await page.storedSettings();
  expect(
    stored.inpageUi.find(({ id }) => id === "sidebarTrigger")?.localConfig,
  ).toMatchObject({ position: "top" });
}, 30000);

it("shows the stored value again when the save fails", async () => {
  const page = await openSettings();
  const save = page.holdNextSave();
  const failed = page.logic.setSettingEnabled(
    SETTINGS_CONFIG.shortcuts.id,
    false,
  );
  await save.reached;
  expect(
    page.logic.state.settingsForSettingsRoute?.shortcuts.config.enabled,
  ).toBe(false);

  save.fail(new Error("offline"));
  await failed;

  expect(
    page.logic.state.settingsForSettingsRoute?.shortcuts.config.enabled,
  ).toBe(true);
  expect(page.logic.state.settingsMutationState).toBe("error");
  expect(page.failures).toEqual(["settings-update-failed"]);
}, 30000);

it("shows the color before the choice again when its save fails", async () => {
  const page = await openSettings();
  const shownColors = () =>
    page.logic.state.settingsForSettingsRoute?.highlightColors.config.colors;
  const before = shownColors();
  expect(before).toBeDefined();
  await page.logic.setHighlightColor("2", "#111111");
  await page.logic.setHighlightColor("2", "#222222");
  const save = page.holdNextSave();
  const failed = page.logic.saveHighlightColor("2", "#222222");
  await save.reached;
  expect(shownColors()?.[2].value).toBe("#222222");

  save.fail(new Error("offline"));
  await failed;

  expect(shownColors()).toEqual(before);
  expect((await page.storedSettings()).highlightColors.config.colors).toEqual(
    before,
  );
  expect(page.failures).toEqual(["settings-update-failed"]);
}, 30000);

it("stores the queued master prompt after the page closes", async () => {
  const page = await openSettings();
  const save = page.holdNextSave();
  const first = page.logic.setAIChatMasterPrompt("Answer in one line.");
  const queued = page.logic.setAIChatMasterPrompt("Answer in Dutch.");
  await save.reached;

  const closed = page.logic.cleanup();
  save.release();
  await Promise.all([first, queued, closed]);

  const stored = await page.storedSettings();
  expect(stored.aiChat.config.masterPrompt).toBe("Answer in Dutch.");
}, 30000);

it("gives the caller a master prompt failure after the page closes", async () => {
  const page = await openSettings();
  const save = page.holdNextSave();
  const failed = page.logic.setAIChatMasterPrompt("Answer in one line.");
  await save.reached;

  const closed = page.logic.cleanup();
  save.fail(new Error("offline"));

  await expect(failed).rejects.toThrow("offline");
  await closed;
}, 30000);

it("reports an X sync change that fails after the page closes", async () => {
  const page = await openSettings();
  const changes = holdCloudCalls(page.cloud, "manage-x-sync");
  const disconnected = page.logic.disconnectXSync();
  const { reply } = await changes.next();

  const closed = page.logic.cleanup();
  reply.reject(new Error("X is offline"));
  await Promise.all([disconnected, closed]);

  expect(page.failures).toEqual(["settings-x-sync"]);
}, 30000);

/** Starts the Kindle setup in the extension. Its tab waits for the test. */
async function startKindleSetup() {
  const page = await openSettings({ isExtensionPage: true });
  const { runtime, tabs } = page.webExtAPIs;
  const opening = Promise.withResolvers<() => void>();
  tabs.create = ((_tab: unknown, opened: () => void) =>
    opening.resolve(opened)) as typeof tabs.create;
  const setup = page.logic.setUpKindleImport();
  const failTab = await opening.promise;
  return {
    ...page,
    failSetup: async () => {
      runtime.lastError = { message: "No window is open" };
      failTab();
      await setup;
    },
  };
}

it("reports a Kindle setup that fails in the extension after the page closes", async () => {
  const page = await startKindleSetup();

  await page.logic.cleanup();
  await page.failSetup();

  expect(page.failures).toEqual(["kindle-import:start-login"]);
}, 30000);

it("reports a Kindle setup of an earlier account once and does not show it", async () => {
  const page = await startKindleSetup();

  await page.switchTo(page.second);
  page.globalLogic.acceptAuthenticatedUser(page.secondUser);
  await page.failSetup();

  expect(page.failures).toEqual(["kindle-import:start-login"]);
  expect(page.logic.state.kindleManualSyncError).toBeNull();
}, 30000);
