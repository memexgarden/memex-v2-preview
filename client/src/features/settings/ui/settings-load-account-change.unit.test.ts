import { expect, it } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  getLinkedAccountsLoadState,
  hasSettingsLoadFailed,
} from "../utils/settings-load-state";
import { SettingsLogic } from "./logic";

/** The settings page of the first of two accounts, with its settings loaded. */
async function openSettings() {
  const app = await setupSharedReadApp();
  const { globalLogic } = app;
  const { settings: plugin } = globalLogic.plugins;
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SettingsLogic({
        services: app.uiServices,
        bgModules: app.bgModules,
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
  await plugin.loadSettings();
  await expect.poll(() => plugin.state.settingsLoadState).toBe("success");
  const accountSettings = () =>
    plugin.getSettingsOf(globalLogic.state.user?.id);
  return {
    logic,
    hasPageSettings: () =>
      !!(logic.state.settingsForSettingsRoute ?? accountSettings()),
    hasLoadFailed: () => hasSettingsLoadFailed(logic.state, plugin.state),
    linkedAccounts: () =>
      getLinkedAccountsLoadState({
        hasAccountSettings: !!accountSettings(),
        pluginState: plugin.state,
      }),
    failSettingsRequests: () =>
      app.failRequests("memex_get_current_user_settings"),
    switchSession: () => app.switchTo(app.second),
    /** The plugin starts no new load for a page without a user. */
    signOut: () => globalLogic.acceptAuthenticatedUser(null as never),
    /** The profile has no settings, so the page must load them. */
    showSecond: async () => {
      globalLogic.acceptAuthenticatedUser({
        ...app.secondUser,
        settings: undefined,
      });
      await plugin.loadSettings().catch(() => undefined);
    },
  };
}

it("ends the load of the linked accounts when the settings of the next account fail", async () => {
  const page = await openSettings();
  page.failSettingsRequests();

  await page.switchSession();
  await page.showSecond();

  await expect.poll(page.linkedAccounts).toBe("error");
}, 30000);

it("ends the load of the page when the settings of the next account fail, and loads them again", async () => {
  const page = await openSettings();
  const goOnline = page.failSettingsRequests();

  await page.switchSession();
  await page.showSecond();
  await expect.poll(page.hasLoadFailed).toBe(true);
  expect(page.hasPageSettings()).toBe(false);

  goOnline();
  page.logic.retryLoad();
  expect(page.hasLoadFailed()).toBe(false);
  await expect.poll(page.hasPageSettings).toBe(true);
  await expect.poll(page.linkedAccounts).toBe("success");
}, 30000);

it("ends the load of the page after a sign-out during the refresh of the linked accounts", async () => {
  const page = await openSettings();
  const goOnline = page.failSettingsRequests();
  await page.switchSession();
  const loaded = page.showSecond();
  page.signOut();
  await loaded;

  await expect.poll(page.hasLoadFailed).toBe(true);
  goOnline();
}, 30000);

it("waits for the settings of the next account without those of the previous one", async () => {
  const page = await openSettings();

  await page.switchSession();
  const loaded = page.showSecond();

  expect(page.hasPageSettings()).toBe(false);
  expect(page.hasLoadFailed()).toBe(false);
  expect(page.linkedAccounts()).toBe("running");
  await loaded;
  await expect.poll(page.hasPageSettings).toBe(true);
}, 30000);
