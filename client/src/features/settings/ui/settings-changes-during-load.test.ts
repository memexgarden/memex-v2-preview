import { expect, it } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { mergeStoredSettingConfig } from "../utils/settings-stored-config-patches";
import { connectionSummary } from "./test-settings-global-plugin";

const { hideScrollbars, searchResultDateFormat, shortcuts } = SETTINGS_CONFIG;

/** The settings of a page, with the real background and database. */
async function openApp(options?: { signedOut: true }) {
  const app = await setupSharedReadApp(options);
  const { aiRuntime } = app.services;
  if (!aiRuntime) throw new Error("Expected the AI runtime service");
  await app.bgModules.auth.refreshCurrentUser(false);
  return {
    ...app,
    settings: app.globalLogic.plugins.settings,
    connect: (ids: string[]) => {
      aiRuntime.listConnections = async () =>
        ids.map((id) => connectionSummary(id)) as never;
    },
    stored: async () => {
      const { rows } = await app.sql.query<{
        settings: Record<string, unknown>;
      }>("select settings from public.user_profiles where id=$1", [
        app.firstUser.id,
      ]);
      return hydrateUserSettingsFromStorage(rows[0].settings);
    },
  };
}
type Settings = Awaited<ReturnType<typeof openApp>>["settings"];

it("keeps an AI connection that arrives during a settings save", async () => {
  const app = await openApp();
  const { settings } = app;
  const shown = () =>
    settings.state.settings?.aiChat.config.aiProviderConnections.map(
      ({ id }) => id,
    );
  app.connect(["earlier"]);
  app.globalLogic.acceptAuthenticatedUser({
    ...app.firstUser,
    settings: await app.bgModules.settings.refreshSettings(),
  });
  await settings.loadSettings();
  expect(shown()).toEqual(["earlier"]);
  const published: (string[] | undefined)[] = [];
  app.bgModules.settings.events.listen((event) => {
    if (event.type === "settingsChanged")
      published.push(
        event.settings?.aiChat.config.aiProviderConnections.map(({ id }) => id),
      );
  });

  app.storage.user.clearUserCache();
  const answer = app.holdNext("user_profiles");
  const saved = settings.updateSettingConfig(hideScrollbars.id, {
    enabled: true,
  });
  await answer.reached;
  app.connect(["earlier", "new"]);
  await settings.refreshDeferredSettings();
  expect(shown()).toEqual(["earlier", "new"]);
  answer.release();
  await saved;

  expect((await app.stored()).hideScrollbars.config.enabled).toBe(true);
  expect(shown()).toEqual(["earlier", "new"]);
  expect(published.at(-1)).toEqual(["earlier", "new"]);
}, 30_000);

it.each<[string, (settings: Settings) => Promise<void>]>([
  [
    "default highlight color",
    (settings) => settings.updateHighlightDefaultColorLocal(3),
  ],
  [
    "highlight colors",
    (settings) => settings.updateHighlightColorsConfig({ defaultColor: 3 }),
  ],
  [
    "sidebar button size",
    (settings) => settings.updateSidebarTriggerSize("large"),
  ],
  [
    "setting",
    (settings) =>
      settings.updateSettingConfig(shortcuts.id, { enabled: false }),
  ],
])(
  "refuses a change of the %s before the settings load and keeps the stored settings",
  async (_, change) => {
    const app = await openApp({ signedOut: true });
    const background = app.bgModules.settings;
    const settings = await background.getSettings();
    if (!settings) throw new Error("Expected the settings of the account");
    await background.updateSettings(
      await mergeStoredSettingConfig(settings, searchResultDateFormat.id, {
        shortDatePattern: "d.M.",
      }),
    );
    const before = await app.stored();
    expect(before.searchResultDateFormat.config.shortDatePattern).toBe("d.M.");

    await expect(change(app.settings)).rejects.toThrow(
      "The settings have not loaded yet. Try again in a moment.",
    );

    expect(await app.stored()).toEqual(before);
  },
  30_000,
);
