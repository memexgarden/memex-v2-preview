// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ACTION_RIBBON_ORDER } from "@app/common/features/users/types";
import { createSidebar } from "./test-sidebar";

vi.mock("./dashboard-surface", () => ({
  preloadSidebarDashboard: vi.fn(),
}));

type Sidebar = ReturnType<typeof createSidebar>;

function expectOneReport(
  sidebar: Sidebar,
  report: { error: Error; context: string; message: string },
): void {
  expect(sidebar.errorEvents.emitDetached.mock.calls).toEqual([
    [
      {
        type: "captureError",
        error: report.error,
        options: { context: report.context, errorClass: "red" },
      },
    ],
  ]);
  expect(sidebar.eventsOfType("showError")).toEqual([
    { type: "showError", errorCategory: "red", message: report.message },
  ]);
}

describe("SidebarLogic writes that fail", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports a button order that was not saved, also after the sidebar closes", async () => {
    for (const closeDuringSave of [false, true]) {
      const sidebar = createSidebar();
      await sidebar.logic.initialize();
      const error = new Error("Failed to fetch");
      const save = Promise.withResolvers<undefined>();
      sidebar.bgModules.settings.updateActionRibbonOrder.mockReturnValue(
        save.promise,
      );
      const [first, second, ...others] = DEFAULT_ACTION_RIBBON_ORDER;
      sidebar.logic.previewActionRibbonOrder(
        [...DEFAULT_ACTION_RIBBON_ORDER],
        [second, first, ...others],
      );

      const finishing = sidebar.logic.finishActionRibbonReorder();
      if (closeDuringSave) await sidebar.logic.cleanup();
      save.reject(error);
      await finishing;

      expectOneReport(sidebar, {
        error,
        context: "sidebar-save-action-ribbon-order",
        message: "Could not save the order of the buttons.",
      });
    }
  });

  it("reports auto mode that was not saved, and does not reload the page", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      reload,
    } as Location);
    const error = new Error("QuotaExceededError");
    sidebar.localStorage.setItem.mockRejectedValue(error);

    await sidebar.logic.enableAutoMode();

    expect(reload).not.toHaveBeenCalled();
    expect(sidebar.logic.state.enableAutoModeState).toBe("error");
    expectOneReport(sidebar, {
      error,
      context: "sidebar-enable-auto-mode",
      message: "Could not turn on auto mode.",
    });
  });

  it("reports a default highlight color that was not saved", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const error = new Error("QuotaExceededError");
    sidebar.settingsPlugin.updateHighlightDefaultColorLocal.mockRejectedValue(
      error,
    );

    await sidebar.logic.setDefaultHighlightColor(2);

    expectOneReport(sidebar, {
      error,
      context: "sidebar-save-default-highlight-color",
      message: "Could not save the default highlight color.",
    });
  });

  it("reports a failed request for the automatic update permission", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const error = new Error("Permission denied");
    sidebar.bgModules.onboarding.requestAutoUpdatePermission.mockRejectedValue(
      error,
    );

    await expect(sidebar.logic.grantAutoUpdatePermission()).rejects.toBe(error);

    expectOneReport(sidebar, {
      error,
      context: "sidebar-grant-auto-update-permission",
      message: "Could not get the permission for automatic updates.",
    });
  });
});
