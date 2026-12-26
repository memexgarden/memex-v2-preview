import { describe, expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { DEFAULT_ACTION_RIBBON_ORDER } from "@app/common/features/users/types";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { publishPdf } from "@/features/global-ui-state/ui/test-fixtures/test-pdf";
import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode-storage";
import { SidebarLogic } from "./sidebar-logic";

runOnTestServer();

type SharedApp = Awaited<ReturnType<typeof setupSharedReadApp>>;

const SAVE_PAGE = {
  type: "shortcutTriggered",
  shortcutId: "savePage",
} as const;

async function openUnsavedPdf(globalLogic: SharedApp["globalLogic"]) {
  const id: string = crypto.randomUUID();
  const pdf = {
    id,
    type: "pdf",
    title: "Paper",
    url: await publishPdf(id),
    created_at: 1,
    updated_at: 1,
    unsaved: true,
  } as PdfContentEntity & { unsaved: true };
  globalLogic.addContentEntitiesToCache([pdf]);
  globalLogic.setCurrentContentEntity(id);
  globalLogic.setViewerStorageReady(true);
  return pdf;
}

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
    let reloads = 0;
    window.location.reload = () => {
      reloads += 1;
    };
    // The browser storage is full.
    const { localStorage } = app.uiServices;
    localStorage.setItem = async () => {
      throw new Error("QuotaExceededError");
    };

    await app.logic.enableAutoMode();

    expect(reloads).toBe(0);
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

  it.each([
    ["saves the second layout pick during the save of the first", false],
    ["goes back to the saved layout when both layout picks fail", true],
  ])(
    "%s",
    async (_, refused) => {
      const app = await setup();
      const { logic } = app;
      await app.globalLogic.plugins.settings.loadSettings();
      await logic.setMode("sidebar");
      if (refused) await app.refuseSettingSaves();
      app.storage.user.clearUserCache();
      const save = app.holdNext("user_profiles");

      logic.plugins.view.selectSidebarLayout("floating");
      await save.reached;
      logic.plugins.view.selectSidebarLayout("sideBySide");
      expect(logic.state.isFloating).toBe(false);
      save.release();
      await vi.waitFor(async () => {
        expect(app.globalLogic.plugins.settings.state).toMatchObject({
          settingsMutationState: refused ? "error" : "success",
        });
        expect(app.errors).toHaveLength(refused ? 3 : 0);
      });

      expect(logic.state.isFloating).toBe(false);
      const { inpageUi } = await app.storedSettings();
      const { askAiDisplay } = inpageUi.find(({ id }) => id === "sidebarMode")!
        .localConfig as { askAiDisplay?: string };
      expect(askAiDisplay).toBe(refused ? undefined : "sidebar");
    },
    30_000,
  );

  it("reports a failed request for the automatic update permission", async () => {
    const app = await setup();
    app.globalLogic.setPermissionRequestVisible(true);
    app.webExtAPIs.windows.create = async () => {
      throw new Error("Permission denied");
    };

    await app.logic.grantAutoUpdatePermission();

    expect(app.errors).toEqual([
      "Could not get the permission for automatic updates.",
    ]);
    expect(app.capturedContexts()).toEqual([
      "sidebar-grant-auto-update-permission",
    ]);
  }, 30_000);

  it.each([false, true])(
    "reports a page save that failed one time (sidebar closed during the save: %s)",
    async (closeDuringSave) => {
      const app = await setup();
      const saves = watchCloudCalls(app).holdEach("save-content-entity");
      const pdf = await openUnsavedPdf(app.globalLogic);

      const handled = app.globalLogic.events.emit(SAVE_PAGE);
      const { fail } = await saves.next();
      if (closeDuringSave) await app.logic.cleanup();
      fail(new Error("offline"));
      await handled;

      expect(app.capturedContexts()).toEqual([
        "sidebar-event-shortcutTriggered",
      ]);
      expect(app.globalLogic.state.contentEntities[pdf.id]).toMatchObject({
        unsaved: true,
      });
      if (!closeDuringSave) {
        expect(app.logic.state).toMatchObject({
          savePageState: "error",
          savePageError: "offline",
        });
      }
    },
    30_000,
  );

  it("shows the saved page also when the sidebar closes during the save", async () => {
    const app = await setup();
    const server = watchCloudCalls(app);
    const save = server.holdRequest("save-content-entity");
    const pdf = await openUnsavedPdf(app.globalLogic);

    const handled = app.globalLogic.events.emit(SAVE_PAGE);
    await save.reached;
    await app.logic.cleanup();
    save.release();
    await handled;

    const [saved, ...others] = await server.saved(app.firstUser.id);
    expect(others).toEqual([]);
    expect(saved).toMatchObject({ type: "pdf", metadata: { url: pdf.url } });
    expect(app.globalLogic.state.currentContentEntity).toBe(saved.id);
    expect(app.capturedContexts()).toEqual([]);
  }, 30_000);

  it("runs each of two theme changes", async () => {
    const app = await setup();
    const before = app.globalLogic.state.colorTheme;

    await Promise.all([app.logic.toggleTheme(), app.logic.toggleTheme()]);

    expect(app.globalLogic.state.colorTheme).toBe(before);
    expect(app.logic.state.toggleThemeState).toBe("success");
  }, 30_000);
});
