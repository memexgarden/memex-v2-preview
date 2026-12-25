import { Effect } from "effect";
import { expect, it } from "vitest";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { connectionSummary } from "@/features/settings/ui/test-settings-global-plugin";
import { mergeStoredSettingConfig } from "@/features/settings/utils/settings-stored-config-patches";

const DATE_FORMAT = SETTINGS_CONFIG.searchResultDateFormat.id;
const SAVED = { shortDatePattern: "d.M." };
const dateOf = (settings: UserSettings | null | undefined) =>
  settings?.searchResultDateFormat.config.shortDatePattern;

/** A signed-in app with loaded settings, the real background and database. */
async function openApp() {
  const app = await setupSharedReadApp();
  const { bgModules, services, sql, firstUser } = app;
  const { aiRuntime } = services;
  if (!aiRuntime) throw new Error("Expected the AI runtime service");
  aiRuntime.listConnections = async () => [connectionSummary("live")] as never;
  await bgModules.auth.refreshCurrentUser(false);
  const loaded = await bgModules.settings.refreshSettings();
  expect(dateOf(loaded)).not.toBe(SAVED.shortDatePattern);
  return {
    ...app,
    loaded,
    saveDate: async () => {
      await bgModules.settings.updateSettings(
        await mergeStoredSettingConfig(loaded, DATE_FORMAT, SAVED),
      );
    },
    cachedDate: async () =>
      dateOf((await bgModules.auth.readCachedCurrentUserForBoot())?.settings),
    storedDate: async () => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id=$1",
        [firstUser.id],
      );
      return dateOf(hydrateUserSettingsFromStorage(rows[0].settings));
    },
  };
}

it("keeps a saved setting in the page when an earlier refresh ends later", async () => {
  const app = await openApp();
  const { settings } = app.globalLogic.plugins;
  app.globalLogic.acceptAuthenticatedUser({
    ...app.firstUser,
    settings: app.loaded,
  });
  await settings.loadSettings();
  const answer = app.holdNext("memex_get_current_user_settings");
  const refresh = settings.refreshDeferredSettings();
  await answer.reached;
  await settings.updateSettingConfig(DATE_FORMAT, SAVED);
  answer.release();
  await refresh;

  expect(dateOf(settings.state.settings)).toBe("d.M.");
  expect(dateOf(app.globalLogic.state.user?.settings)).toBe("d.M.");
  await settings.updateSettingConfig(SETTINGS_CONFIG.shortcuts.id, {
    enabled: false,
  });
  expect(await app.storedDate()).toBe("d.M.");
}, 30_000);

it("sends the saved setting to the tabs and the cache when an earlier refresh ends later", async () => {
  const app = await openApp();
  const { settings } = app.modules;
  const published: UserSettings[] = [];
  settings.events.listen((event) => {
    if (event.type === "settingsChanged") published.push(event.settings);
  });
  const answer = app.holdNext("memex_get_current_user_settings");
  const refresh = settings.refreshSettings();
  await answer.reached;
  await app.saveDate();
  const beforeEnd = published.length;
  answer.release();

  expect(dateOf(await refresh)).toBe("d.M.");
  expect(published.length).toBeGreaterThan(beforeEnd);
  expect(dateOf(published.at(-1))).toBe("d.M.");
  expect(
    published.at(-1)?.aiChat.config.aiProviderConnections.map(({ id }) => id),
  ).toEqual(["live"]);
  expect(await app.cachedDate()).toBe("d.M.");
}, 30_000);

it("keeps a saved setting in the cache when an earlier profile read ends later", async () => {
  const app = await openApp();
  const answer = app.holdNext("memex_get_page_user_profile");
  const read = app.bgModules.auth.refreshCurrentUser(false);
  await answer.reached;
  await app.saveDate();
  answer.release();

  expect(dateOf((await read)?.settings)).toBe("d.M.");
  expect(await app.cachedDate()).toBe("d.M.");
}, 30_000);

it("takes a setting from a refresh that started after the save", async () => {
  const app = await openApp();
  await app.saveDate();
  // Another device stores the setting again.
  await Effect.runPromise(
    app.storage.user.setUserSettings(app.firstUser.id, app.loaded),
  );

  const refreshed = await app.bgModules.settings.refreshSettings();

  expect(dateOf(refreshed)).toBe(dateOf(app.loaded));
  expect(await app.cachedDate()).toBe(dateOf(app.loaded));
}, 30_000);
