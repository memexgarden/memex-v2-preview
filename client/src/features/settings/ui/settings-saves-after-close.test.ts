import { expect, it } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SettingsLogic } from "./logic";

async function openSettings() {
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
        services: app.uiServices,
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
