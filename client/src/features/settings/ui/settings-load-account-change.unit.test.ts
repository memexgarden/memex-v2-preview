import { expect, it, onTestFinished } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

/** Keeps the result of the next stored settings read back until the release. */
function holdSettingsRead({
  storage,
}: Pick<Awaited<ReturnType<typeof setupSharedReadApp>>, "storage">) {
  const read = storage.user.getCurrentUserSettings;
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  storage.user.getCurrentUserSettings = async (...input) => {
    storage.user.getCurrentUserSettings = read;
    const settings = await read.apply(storage.user, input);
    reached.resolve();
    await release.promise;
    return settings;
  };
  return { reached: reached.promise, release: release.resolve };
}

it("keeps the settings of the next account when an earlier load ends late", async () => {
  const app = await setupSharedReadApp();
  const { globalLogic } = app;
  const { settings: plugin } = globalLogic.plugins;
  const read = holdSettingsRead(app);
  globalLogic.acceptAuthenticatedUser({
    ...app.firstUser,
    settings: undefined,
  });
  const earlier = plugin.loadSettings();
  await read.reached;

  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  await plugin.loadSettings();
  const { settings } = plugin.state;
  read.release();
  await earlier;

  expect(plugin.state).toMatchObject({
    settingsLoadState: "success",
    settingsLoadError: null,
  });
  expect(plugin.state.settings).toBe(settings);
  expect(globalLogic.state.user?.id).toBe(app.secondUser.id);
}, 30000);
