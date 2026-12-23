import { expect, it } from "vitest";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

it("keeps the settings of the next account when an earlier load ends late", async () => {
  const app = await setupSharedReadApp();
  const { globalLogic, cloud } = app;
  const { settings: plugin } = globalLogic.plugins;
  const reads = holdCloudCalls(cloud, "get-current-user-settings");
  globalLogic.acceptAuthenticatedUser({
    ...app.firstUser,
    settings: undefined,
  });
  const earlier = plugin.loadSettings();
  const { reply } = await reads.next();

  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  await plugin.loadSettings();
  const { settings } = plugin.state;
  reply.resolve({ settings: app.firstUser.settings });
  await earlier;

  expect(plugin.state).toMatchObject({
    settingsLoadState: "success",
    settingsLoadError: null,
  });
  expect(plugin.state.settings).toBe(settings);
  expect(globalLogic.state.user?.id).toBe(app.secondUser.id);
}, 30000);
