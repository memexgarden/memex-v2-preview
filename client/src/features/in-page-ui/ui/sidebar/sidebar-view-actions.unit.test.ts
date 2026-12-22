// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { getMemexUrl } from "@/utils/memex-url-utils";
import { PAGE_ID } from "./test-sidebar";
import { createSidebarView } from "./test-sidebar-view";

vi.mock("@/features/settings/preload-ui", () => ({
  preloadSettingsUI: vi.fn(),
}));
vi.mock("./dashboard-surface", () => ({
  preloadSidebarDashboard: vi.fn(),
}));

/** The sidebar and its view, with new inputs as the owning hook gives them. */
async function createView(options?: Parameters<typeof createSidebarView>[0]) {
  const sidebar = await createSidebarView(options);
  return {
    ...sidebar,
    changeInputs: (changes: Parameters<typeof sidebar.nextInputs>[0]) =>
      sidebar.inputsOwner.receiveInputs(sidebar.nextInputs(changes)),
  };
}

/** An open sidebar with its menus and tag picker open. */
async function createViewWithOpenMenus(
  options?: Parameters<typeof createView>[0],
) {
  const sidebar = await createView(options);
  await sidebar.logic.setMode("sidebar");
  await sidebar.logic.openTagPicker({
    targetElement: document.createElement("button"),
  });
  sidebar.view.setSidebarMenuOpen(true);
  sidebar.view.setMoreMenuOpen(true);
  return {
    ...sidebar,
    expectMenusClosed() {
      expect(sidebar.logic.state.isTagPickerOpen).toBe(false);
      expect(sidebar.logic.state.tagPickerTargetElement).toBeUndefined();
      expect(sidebar.view.state.isSidebarMenuOpen).toBe(false);
    },
  };
}

describe("Sidebar footer routes", () => {
  it("opens Ask AI and passes the shift key on", async () => {
    const sidebar = await createViewWithOpenMenus();
    sidebar.globalState.currentContentEntity = PAGE_ID;

    sidebar.view.openAskFromFooter(false);
    sidebar.expectMenusClosed();
    sidebar.view.openAskFromFooter(true);
    expect(sidebar.eventsOfType("sidebarOpen")).toMatchObject([
      { route: "agent-chat", tab: "summarize", instantExecute: true },
      { route: "agent-chat", tab: "agent-chat" },
    ]);
  });

  it("asks the phone for a summary, and reopens a chat that is already there", async () => {
    const openSummary = vi.fn();
    const sidebar = await createViewWithOpenMenus({
      phoneShellAdapter: { openSummary },
    });

    sidebar.view.openAskFromFooter(false);
    sidebar.expectMenusClosed();
    expect(openSummary).toHaveBeenCalledOnce();
    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([]);

    await sidebar.events.emit({
      type: "sidebarOpen",
      route: "agent-chat",
      mode: "sidebar",
    });
    sidebar.view.openAskFromFooter(false);
    expect(openSummary).toHaveBeenCalledOnce();
    expect(sidebar.eventsOfType("sidebarOpen")[1]).toEqual({
      type: "sidebarOpen",
      route: "agent-chat",
      mode: "sidebar",
      forceOpen: true,
    });
  });

  it("opens the search in the sidebar, or the Dashboard with the shift key", async () => {
    const sidebar = await createViewWithOpenMenus();
    const open = vi.spyOn(window, "open").mockReturnValue(null);

    sidebar.view.openSearchFromFooter(true);
    expect(open).toHaveBeenCalledWith(
      getMemexUrl("/dashboard"),
      "_blank",
      "noopener,noreferrer",
    );
    open.mockRestore();
    expect(sidebar.view.state.isSidebarMenuOpen).toBe(true);
    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([]);

    sidebar.view.openSearchFromFooter(false);
    sidebar.expectMenusClosed();
    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        route: "search",
        mode: "sidebar",
        forceOpen: true,
        queryMode: "search",
      },
    ]);
  });

  it("opens the notes in the sidebar, or in the phone's own view", async () => {
    const sidebar = await createViewWithOpenMenus();

    sidebar.view.openNotesFromFooter();
    sidebar.expectMenusClosed();
    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        route: "notes",
        mode: "sidebar",
        forceOpen: true,
      },
    ]);

    const openNotes = vi.fn();
    sidebar.changeInputs({ phoneShellAdapter: { openNotes } });
    sidebar.view.openNotesFromFooter();
    expect(openNotes).toHaveBeenCalledOnce();
    expect(sidebar.eventsOfType("sidebarOpen")).toHaveLength(1);
  });

  it("opens the settings and closes all menus", async () => {
    const sidebar = await createViewWithOpenMenus();

    sidebar.view.openSettingsFromMenu();

    sidebar.expectMenusClosed();
    expect(sidebar.view.state.isMoreMenuOpen).toBe(false);
    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      { type: "sidebarOpen", route: "settings" },
    ]);
  });

  it("opens the transcript in place of the tag picker", async () => {
    const sidebar = await createViewWithOpenMenus();

    sidebar.view.openReaderFromFooter(undefined);

    expect(sidebar.logic.state.isTagPickerOpen).toBe(false);
    expect(sidebar.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        route: "transcript",
        mode: "sidebar",
        forceOpen: true,
        readerContent: undefined,
      },
    ]);
  });
});

describe("Sidebar footer tag picker", () => {
  it("opens and closes the tag picker, or the auto-tagging manager with the shift key", async () => {
    const { logic, view } = await createView();
    view.setSidebarMenuOpen(true);

    view.openTagPickerFromFooter(false);
    expect(view.state.isSidebarMenuOpen).toBe(false);
    await vi.waitFor(() => expect(logic.state.isTagPickerOpen).toBe(true));
    expect(logic.state.mode).toBe("ribbon");

    view.openTagPickerFromFooter(false);
    expect(logic.state.isTagPickerOpen).toBe(false);

    view.openTagPickerFromFooter(true);
    expect(logic.state.isAutoTaggingManagerOpen).toBe(true);
  });

  it("shows the tag picker as a sheet on a phone and closes the sheet with it", async () => {
    const { logic, view } = await createView({
      useMobileActionBarLayout: true,
    });

    view.openTagPickerFromFooter(false);
    expect(logic.state.mode).toBe("sidebar");
    await vi.waitFor(() => expect(logic.state.isTagPickerOpen).toBe(true));
    view.setSidebarMenuOpen(true);

    view.closeSidebarOverlay();
    expect(logic.state.isTagPickerOpen).toBe(false);
    expect(logic.state.mode).toBe("default");
    expect(view.state.isSidebarMenuOpen).toBe(false);
  });

  it("closes the open sidebar when no tag picker is open", async () => {
    const { logic, view } = await createView();
    await logic.setMode("sidebar");

    view.closeSidebarOverlay();

    expect(logic.state.mode).toBe("default");
  });
});

describe("Sidebar page save button", () => {
  const savedPage = {
    shiftKey: false,
    isPageSaved: true,
    isDeletePendingForCurrentPage: false,
  };

  it("saves the page, then asks before it deletes the saved page", async () => {
    const { view, globalLogic } = await createView();

    view.handleSavePageClick({ ...savedPage, isPageSaved: false });
    expect(globalLogic.savePage).toHaveBeenCalledOnce();

    // The pointer is still on the button after the save.
    view.handleSavePageClick(savedPage);
    expect(globalLogic.stageCurrentPageDelete).not.toHaveBeenCalled();

    view.setSuppressSaveDeleteHover(false);
    globalLogic.stageCurrentPageDelete.mockReturnValueOnce(false);
    view.handleSavePageClick(savedPage);
    expect(globalLogic.showDeletePageConfirmation).not.toHaveBeenCalled();

    view.handleSavePageClick(savedPage);
    expect(globalLogic.showDeletePageConfirmation).toHaveBeenCalledOnce();
  });

  it("asks again for a delete that waits, also with the shift key", async () => {
    const { view, globalLogic } = await createView();

    view.handleSavePageClick({
      ...savedPage,
      shiftKey: true,
      isDeletePendingForCurrentPage: true,
    });

    expect(globalLogic.showDeletePageConfirmation).toHaveBeenCalledOnce();
    expect(globalLogic.stageCurrentPageDelete).not.toHaveBeenCalled();
    expect(
      globalLogic.showCurrentWindowTabImportOverlay,
    ).not.toHaveBeenCalled();
  });

  it("offers to save all tabs of the window with the shift key", async () => {
    const { view, globalLogic } = await createView();

    view.handleSavePageClick({ ...savedPage, shiftKey: true });

    expect(
      globalLogic.showCurrentWindowTabImportOverlay,
    ).toHaveBeenCalledOnce();
    expect(globalLogic.stageCurrentPageDelete).not.toHaveBeenCalled();
  });
});

describe("Sidebar on a phone", () => {
  it("hides for the session and tells the app", async () => {
    const { logic, view, mobileActionSidebarBridge } = await createView();

    view.hideForSession();

    expect(logic.state.mode).toBe("hidden");
    expect(mobileActionSidebarBridge.postVisibility).toHaveBeenCalledWith(
      false,
      "user-preference",
    );
  });

  it("shows and hides from the top bar in the layout of the device", async () => {
    const { logic, view, mobileActionSidebarBridge, changeInputs } =
      await createView();

    view.toggleMobileActionSidebarFromTopBar(false);
    expect(logic.state.mode).toBe("hidden");
    expect(mobileActionSidebarBridge.postVisibility).toHaveBeenLastCalledWith(
      false,
      "user-preference",
    );

    view.toggleMobileActionSidebarFromTopBar(true);
    expect(logic.state.mode).toBe("default");
    expect(mobileActionSidebarBridge.postVisibility).toHaveBeenLastCalledWith(
      true,
      "user-preference",
    );

    changeInputs({ shouldUseSideBySideMobileBrowserLayout: true });
    view.toggleMobileActionSidebarFromTopBar(true);
    expect(logic.state.mode).toBe("sidebar");
  });

  it("follows a Dashboard route with its sheet on a phone only", async () => {
    const { logic, view, changeInputs } = await createView();

    view.handleDashboardSidebarRouteActivated();
    expect(logic.state.mode).toBe("default");

    changeInputs({ useMobileActionBarLayout: true });
    view.handleDashboardSidebarRouteActivated();
    expect(logic.state.mode).toBe("sidebar");
    view.handleDashboardSidebarRouteClosed();
    expect(logic.state.mode).toBe("default");
  });
});
