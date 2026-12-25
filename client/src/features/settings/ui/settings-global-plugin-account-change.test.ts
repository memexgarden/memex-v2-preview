import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { connectionSummary } from "./test-settings-global-plugin";

const SCROLLBARS = SETTINGS_CONFIG.hideScrollbars.id;
const DATE_FORMAT = SETTINGS_CONFIG.searchResultDateFormat.id;
const EARLIER_ACCOUNT = "settings-earlier-account-failed";
type Account = "firstUser" | "secondUser";

/** The settings of the first of two accounts, with the real background and database. */
async function openApp() {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, services, storage, sql, holdNext } = app;
  const { settings } = globalLogic.plugins;
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  await settings.loadSettings();
  await expect.poll(() => settings.state.settingsLoadState).toBe("success");
  const storedRow = async (account: Account) => {
    const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
      "select settings from public.user_profiles where id=$1",
      [app[account].id],
    );
    return rows[0].settings;
  };
  const switchSession = () => app.switchTo(app.second);
  /** Holds the first request of the next save, which comes before its write. */
  const holdNextRead = () => {
    storage.user.clearUserCache();
    return holdNext("user_profiles");
  };
  return {
    settings,
    failures,
    holdNext,
    storedRow,
    switchSession,
    shownUser: () => globalLogic.state.user,
    holdNextRead,
    /** Holds the answers of the next save, in the order of its requests. */
    holdNextSave: () => {
      const read = holdNextRead();
      const write = async () => {
        await read.reached;
        const held = holdNext("user_profiles");
        read.release();
        await held.reached;
        return held;
      };
      return {
        write,
        /** The first account has the change, and the save has not ended. */
        stored: async () => {
          const held = await write();
          const readback = holdNext("user_profiles");
          held.release();
          await readback.reached;
          return readback;
        },
      };
    },
    /** The first account has one connected AI provider. */
    connectAiProvider: async () => {
      const models = Promise.withResolvers<AiRuntimeModel[]>();
      onTestFinished(() => models.resolve([]));
      const connection = connectionSummary("first-connection");
      const { aiRuntime } = services;
      if (!aiRuntime) throw new Error("Expected the AI runtime service");
      aiRuntime.listConnections = async () => [connection] as never;
      aiRuntime.listConnectionModelsEffect = () =>
        Effect.promise(() => models.promise);
      await settings.refreshDeferredSettings();
      expect(connectionIds()).toEqual([connection.id]);
      return models;
    },
    connectionIds,
    /** The provider runtime removes the connection of the first account. */
    removeAiProvider: () => {
      const { aiRuntime } = services;
      if (!aiRuntime) throw new Error("Expected the AI runtime service");
      aiRuntime.deleteConnection = async () => undefined;
      return bgModules.aiExecutions.deleteConnection("first-connection");
    },
    showSecond: () => globalLogic.acceptAuthenticatedUser(app.secondUser),
    signInSecond: async () => {
      await switchSession();
      const profile = await storage.user.getCurrentUserSettings(
        app.secondUser.id,
      );
      globalLogic.acceptAuthenticatedUser({
        ...app.secondUser,
        settings: profile ?? undefined,
      });
      await settings.loadSettings();
    },
    stored: async (account: Account) => {
      const { hideScrollbars, searchResultDateFormat } =
        hydrateUserSettingsFromStorage(await storedRow(account));
      return {
        hidden: hideScrollbars.config.enabled,
        date: searchResultDateFormat.config.shortDatePattern,
      };
    },
  };
  function connectionIds() {
    return settings.state.settings?.aiChat.config.aiProviderConnections.map(
      (connection) => connection.id,
    );
  }
}
type OpenApp = Awaited<ReturnType<typeof openApp>>;

const hideScrollbars = ({ settings }: OpenApp) =>
  settings.updateSettingConfig(SCROLLBARS, { enabled: true });
const changeDateFormat = ({ settings }: OpenApp) =>
  settings.updateSettingConfig(DATE_FORMAT, { shortDatePattern: "d.M." });

it("does not show or store the late settings of an account for the next account", async () => {
  const app = await openApp();
  const before = await app.stored("secondUser");
  const save = app.holdNextSave();
  const saved = hideScrollbars(app);
  const answer = await save.stored();

  await app.signInSecond();
  answer.release();
  await saved;

  expect(app.failures).toEqual([]);
  expect(await app.stored("firstUser")).toMatchObject({ hidden: true });
  expect(app.settings.state.settings?.hideScrollbars.config.enabled).toBe(
    before.hidden,
  );
  expect(app.shownUser()?.settings?.hideScrollbars.config.enabled).toBe(
    before.hidden,
  );
  await changeDateFormat(app);
  expect(await app.stored("secondUser")).toEqual({ ...before, date: "d.M." });
}, 30000);

it.each<[string, (app: OpenApp) => Promise<void>]>([
  ["setting", changeDateFormat],
  [
    "feature flag",
    ({ settings }) =>
      settings.updateFeatureFlagConfig(SETTINGS_CONFIG.featureFlags.config),
  ],
  [
    "highlight color",
    ({ settings }) => settings.updateHighlightColorsConfig({ defaultColor: 3 }),
  ],
  [
    "local setting",
    ({ settings }) => settings.updateSidebarTriggerPosition("bottom"),
  ],
])(
  "reports a queued %s change one time and does not store it for the next account",
  async (_, change) => {
    const app = await openApp();
    const before = await app.storedRow("secondUser");
    const save = app.holdNextSave();
    const first = hideScrollbars(app);
    const queued = change(app);
    const answer = await save.stored();
    const stored = await app.storedRow("firstUser");

    await app.signInSecond();
    answer.release();
    await Promise.all([first, queued]);

    expect(await app.storedRow("secondUser")).toEqual(before);
    expect(await app.storedRow("firstUser")).toEqual(stored);
    expect(app.failures).toEqual([EARLIER_ACCOUNT]);
  },
  30000,
);

it("reports a save that fails after another account signs in one time", async () => {
  const app = await openApp();
  const save = app.holdNextSave();
  const saved = hideScrollbars(app);
  const answer = await save.write();

  await app.signInSecond();
  answer.fail(new Error("offline"));
  await saved;

  expect(app.failures).toEqual([EARLIER_ACCOUNT]);
  expect(app.settings.state.settingsMutationError).toBeNull();
}, 30000);

it("does not mix the settings of two accounts before the new settings load", async () => {
  const app = await openApp();
  const before = await app.stored("secondUser");
  await hideScrollbars(app);

  await app.switchSession();
  app.showSecond();
  await changeDateFormat(app);

  expect(await app.stored("secondUser")).toEqual({ ...before, date: "d.M." });
}, 30000);

it("does not store a change for the next account while the page shows the previous one", async () => {
  const app = await openApp();
  const before = await app.stored("secondUser");

  await app.switchSession();
  await hideScrollbars(app);

  expect(await app.stored("secondUser")).toEqual(before);
  expect(app.failures).toEqual([EARLIER_ACCOUNT]);
}, 30000);

it("keeps both changes when the page closes during the first save", async () => {
  const app = await openApp();
  const save = app.holdNextSave();
  const first = hideScrollbars(app);
  const queued = changeDateFormat(app);
  const answer = await save.stored();

  await app.settings.cleanup();
  answer.release();
  await Promise.all([first, queued]);

  expect(await app.stored("firstUser")).toEqual({ hidden: true, date: "d.M." });
}, 30000);

it("gives a failed save to its caller after the page closes and stores the next change", async () => {
  const app = await openApp();
  const before = await app.stored("firstUser");
  const save = app.holdNextRead();
  const failed = expect(hideScrollbars(app)).rejects.toMatchObject({
    message: expect.stringContaining("offline"),
  });
  const queued = changeDateFormat(app);
  await save.reached;

  await app.settings.cleanup();
  save.fail(new Error("offline"));
  await Promise.all([failed, queued]);

  expect(await app.stored("firstUser")).toEqual({ ...before, date: "d.M." });
}, 30000);

it("does not store the AI models of an account for the next account", async () => {
  const app = await openApp();
  const models = await app.connectAiProvider();
  const before = await app.storedRow("secondUser");
  const loading = app.settings.loadMissingProviderRuntimeModels();

  await app.signInSecond();
  models.resolve([{ id: "model", name: "Model" }] as AiRuntimeModel[]);
  await loading;

  expect(await app.storedRow("secondUser")).toEqual(before);
}, 30000);

it("does not show the AI connections of an account to the next account", async () => {
  const app = await openApp();
  await app.connectAiProvider();

  await app.signInSecond();

  expect(app.connectionIds()).toEqual([]);
}, 30000);

it("reports a failed settings refresh after the removal of an AI connection", async () => {
  const app = await openApp();
  await app.connectAiProvider();
  const answer = app.holdNext("memex_get_current_user_settings");

  await app.removeAiProvider();
  await answer.reached;
  answer.fail(new Error("offline"));

  await expect
    .poll(() => app.failures)
    .toEqual(["refresh-user-settings-ai-provider-connections"]);
}, 30000);

it("does not report the failed settings refresh of an earlier account", async () => {
  const app = await openApp();
  const answer = app.holdNext("memex_get_current_user_settings");
  const refresh = app.settings.refreshDeferredSettings();
  await answer.reached;

  await app.switchSession();
  app.showSecond();
  answer.release();
  await refresh;

  expect(app.failures).toEqual([]);
  expect(app.settings.state.aiProviderConnectionsLoadState).not.toBe("error");
}, 30000);

it("loads the AI connections of the next account that an open page asked for", async () => {
  const app = await openApp();
  await app.connectAiProvider();

  await app.switchSession();
  app.showSecond();
  const asked = app.settings.refreshDeferredSettings();
  expect(app.settings.getSettingsOf(app.shownUser()?.id)).toBeUndefined();
  await app.signInSecond();
  await asked;

  await expect
    .poll(() => app.settings.state.aiProviderConnectionsLoadState)
    .toBe("success");
  expect(app.connectionIds()).toEqual(["first-connection"]);
}, 30000);
