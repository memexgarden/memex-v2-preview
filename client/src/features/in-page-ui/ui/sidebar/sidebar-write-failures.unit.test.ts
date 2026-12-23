import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { DEFAULT_ACTION_RIBBON_ORDER } from "@app/common/features/users/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode-storage";
import { SidebarLogic } from "./sidebar-logic";

/** The real sidebar with the real app, Storage and database. */
async function setup() {
  const app = await setupSharedReadApp();
  const { sql, globalLogic, uiServices, firstUser } = app;
  const errors: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
  });
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SidebarLogic({
        services: uiServices,
        globalLogic,
        bgModules: app.bgModules,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          loadState: "success",
          canShowActivationIntro: false,
          isTriggerBlockedBySettings: false,
          useMobileActionBarLayout: false,
          shouldUseSideBySideMobileBrowserLayout: false,
        },
      }),
  );
  app.capturedErrors.length = 0;
  return {
    ...app,
    logic,
    errors,
    /** The contexts of the captured errors. */
    capturedContexts: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
    storedSettings: async () => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id = $1",
        [firstUser.id],
      );
      return hydrateUserSettingsFromStorage(rows[0].settings);
    },
    /** The database refuses each change of the settings of this account. */
    refuseSettingSaves: async () => {
      await sql.query(
        "create or replace function public.refuse_settings() returns trigger language plpgsql as $$ begin raise exception 'settings refused'; end $$",
      );
      await sql.query(
        `create or replace trigger refuse_settings before update on public.user_profiles for each row when (new.id = '${firstUser.id}' and new.settings is distinct from old.settings) execute function public.refuse_settings()`,
      );
      const consoleCalls = installExpectedConsoleCallTracker([
        { method: "error", messageIncludes: "settings refused" },
      ]);
      onTestFinished(() => consoleCalls.restore());
    },
  };
}

describe("SidebarLogic writes that fail", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    "reports a button order that was not saved (sidebar closed during the save: %s)",
    async (closeDuringSave) => {
      const app = await setup();
      const { logic } = app;
      const before = await app.storedSettings();
      await app.refuseSettingSaves();
      const [first, second, ...others] = DEFAULT_ACTION_RIBBON_ORDER;
      logic.previewActionRibbonOrder(
        [...DEFAULT_ACTION_RIBBON_ORDER],
        [second, first, ...others],
      );
      app.storage.user.clearUserCache();
      const save = app.holdNext("user_profiles");

      const finishing = logic.finishActionRibbonReorder();
      await save.reached;
      if (closeDuringSave) await logic.cleanup();
      save.release();
      await finishing;

      expect(app.errors).toEqual(["Could not save the order of the buttons."]);
      expect(app.capturedContexts()).toEqual([
        "sidebar-save-action-ribbon-order",
      ]);
      expect(await app.storedSettings()).toEqual(before);
    },
    30_000,
  );

  it("reports auto mode that was not saved, and does not reload the page", async () => {
    const app = await setup();
    const reload = vi.spyOn(window.location, "reload");
    const { localStorage } = app.uiServices;
    vi.spyOn(localStorage, "setItem").mockRejectedValue(
      new Error("QuotaExceededError"),
    );

    await app.logic.enableAutoMode();

    expect(reload).not.toHaveBeenCalled();
    expect(await localStorage.getItem(AUTO_MODE_STORAGE_KEY)).toBeFalsy();
    expect(app.logic.state.enableAutoModeState).toBe("error");
    expect(app.errors).toEqual(["Could not turn on auto mode."]);
    expect(app.capturedContexts()).toEqual(["sidebar-enable-auto-mode"]);
  }, 30_000);

  it("reports a default highlight color that was not saved", async () => {
    const app = await setup();
    await app.globalLogic.plugins.settings.loadSettings();
    await app.refuseSettingSaves();

    await app.logic.setDefaultHighlightColor(2);

    expect((await app.storedSettings()).highlightColors.localConfig).toEqual({
      defaultColor: 1,
    });
    expect(app.errors).toEqual(["Could not save the default highlight color."]);
    expect(app.capturedContexts()).toEqual([
      "sidebar-save-default-highlight-color",
    ]);
  }, 30_000);

  it("reports a failed request for the automatic update permission", async () => {
    const app = await setup();
    app.globalLogic.setPermissionRequestVisible(true);
    vi.spyOn(app.webExtAPIs.windows, "create").mockRejectedValue(
      new Error("Permission denied"),
    );

    await expect(app.logic.grantAutoUpdatePermission()).rejects.toThrow(
      "Permission denied",
    );

    expect(app.errors).toEqual([
      "Could not get the permission for automatic updates.",
    ]);
    expect(app.capturedContexts()).toEqual([
      "sidebar-grant-auto-update-permission",
    ]);
  }, 30_000);
});
