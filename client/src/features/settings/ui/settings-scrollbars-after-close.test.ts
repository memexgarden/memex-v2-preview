import { expect, it, onTestFinished, vi } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSettingsViewLogic } from "./test-settings-view-logic";

it("shows the scrollbars again and reports a save that fails after the settings close", async () => {
  const { globalLogic, bgModules, storage, sql, firstUser, holdNext } =
    await setupSharedReadApp();
  vi.stubGlobal("MutationObserver", window.MutationObserver);
  const { settings } = globalLogic.plugins;
  await settings.loadSettings();
  const { logic, reported } = setupSettingsViewLogic({
    settingsPlugin: settings,
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const isHidden = () => document.documentElement.dataset.hideScrollbars;
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  const shown = isHidden();

  storage.user.clearUserCache();
  const request = holdNext("user_profiles");
  const save = logic.setHideScrollbars(true);
  await request.reached;
  expect(isHidden()).toBe("true");
  const closed = logic.cleanup();
  request.fail(new Error("offline"));
  await Promise.all([save, closed]);

  expect(isHidden()).toBe(shown);
  expect(reported).toEqual(["save-hide-scrollbars"]);
  const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
    "select settings from public.user_profiles where id = $1",
    [firstUser.id],
  );
  expect(
    hydrateUserSettingsFromStorage(rows[0].settings).hideScrollbars.config
      .enabled,
  ).toBe(SETTINGS_CONFIG.hideScrollbars.config.enabled);
}, 30000);
