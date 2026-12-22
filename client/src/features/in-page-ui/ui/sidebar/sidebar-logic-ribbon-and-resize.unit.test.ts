// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSidebar } from "./test-sidebar";
import { SIDEBAR_MIN_WIDTH } from "./sidebar-constants";

vi.mock("@/features/settings/preload-ui", () => ({
  preloadSettingsUI: vi.fn(),
}));
vi.mock("./dashboard-surface", () => ({
  preloadSidebarDashboard: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("SidebarLogic ribbon close", () => {
  it("closes the ribbon after the delay unless the close is cancelled", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = createSidebar({ ribbonCloseDelayMs: 200 });
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("ribbon");

    sidebar.logic.scheduleRibbonClose();
    vi.advanceTimersByTime(150);
    sidebar.logic.cancelRibbonClose();
    vi.advanceTimersByTime(200);
    expect(sidebar.logic.state.mode).toBe("ribbon");

    sidebar.logic.scheduleRibbonClose();
    vi.advanceTimersByTime(200);
    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("cancels a timed ribbon close when the mode changes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = createSidebar({ ribbonCloseDelayMs: 200 });
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("ribbon");

    sidebar.logic.scheduleRibbonClose();
    await sidebar.logic.setMode("sidebar");
    vi.advanceTimersByTime(200);

    expect(sidebar.logic.state.mode).toBe("sidebar");
  });

  it("forgets the mode before a save by shortcut when the sidebar opens", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = createSidebar({ shortcutSaveRibbonVisibleMs: 1500 });
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("hidden");
    await sidebar.events.emit({
      type: "shortcutTriggered",
      shortcutId: "savePage",
    });
    expect(sidebar.logic.state.mode).toBe("ribbon");

    await sidebar.logic.setMode("sidebar");
    await sidebar.logic.setMode("ribbon");
    sidebar.logic.closeRibbonImmediately();
    vi.advanceTimersByTime(1500);

    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("keeps the ribbon open while auto highlight is on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = createSidebar({ ribbonCloseDelayMs: 200 });
    await sidebar.logic.initialize();

    await sidebar.events.emit({
      type: "autoHighlightModeChanged",
      isActive: true,
    });
    expect(sidebar.logic.state.mode).toBe("ribbon");
    sidebar.logic.scheduleRibbonClose();
    sidebar.logic.closeRibbonImmediately();
    vi.advanceTimersByTime(200);
    expect(sidebar.logic.state.mode).toBe("ribbon");

    await sidebar.events.emit({
      type: "autoHighlightModeChanged",
      isActive: false,
    });
    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("closes the tag picker first, then the ribbon", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("ribbon");
    await sidebar.logic.openTagPicker();

    sidebar.logic.closeRibbonImmediately();
    expect(sidebar.logic.state.isTagPickerOpen).toBe(false);
    expect(sidebar.logic.state.mode).toBe("default");
  });

  it("keeps the ribbon on a timed close while the tag picker is open", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = createSidebar({ ribbonCloseDelayMs: 200 });
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("ribbon");
    const opening = sidebar.logic.openTagPicker();
    await vi.advanceTimersByTimeAsync(0);
    await opening;

    sidebar.logic.scheduleRibbonClose();
    vi.advanceTimersByTime(200);

    expect(sidebar.logic.state.mode).toBe("ribbon");
  });
});

describe("SidebarLogic resize", () => {
  it("resizes with the pointer and saves the width", async () => {
    const onResizeStart = vi.fn();
    const onResizeEnd = vi.fn();
    const sidebar = createSidebar({ onResizeStart, onResizeEnd });
    await sidebar.logic.initialize();
    document.body.style.cursor = "pointer";

    sidebar.logic.startResizing();
    expect(sidebar.logic.state.isResizing).toBe(true);
    expect(onResizeStart).toHaveBeenCalledOnce();
    expect(document.body.style.cursor).toBe("ew-resize");
    expect(document.body.style.userSelect).toBe("none");

    document.dispatchEvent(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 600 }),
    );
    document.dispatchEvent(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 20 }),
    );
    await vi.waitFor(() => expect(sidebar.logic.state.width).toBe(600));
    document.dispatchEvent(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 640 }),
    );
    document.dispatchEvent(new MouseEvent("mouseup"));

    await vi.waitFor(() =>
      expect(
        sidebar.settingsPlugin.updateSidebarModeLocalConfig,
      ).toHaveBeenCalledWith({ sidebarWidth: 640 }),
    );
    expect(sidebar.logic.state.width).toBe(640);
    expect(sidebar.logic.state.isResizing).toBe(false);
    expect(onResizeEnd).toHaveBeenCalledWith(640);
    expect(document.body.style.cursor).toBe("pointer");
    expect(document.body.style.userSelect).toBe("");

    document.dispatchEvent(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 700 }),
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(sidebar.logic.state.width).toBe(640);
  });

  it("ignores a width outside the limits", async () => {
    const sidebar = createSidebar({ maxWidth: 700 });
    await sidebar.logic.initialize();
    sidebar.logic.startResizing();

    sidebar.logic.resize(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 800 }),
    );
    sidebar.logic.resize(
      new MouseEvent("mousemove", {
        clientX: window.innerWidth - SIDEBAR_MIN_WIDTH + 1,
      }),
    );
    await sidebar.logic.stopResizing();
    expect(sidebar.logic.state.width).toBeUndefined();

    sidebar.logic.startResizing();
    sidebar.logic.resize(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 700 }),
    );
    await sidebar.logic.stopResizing();
    expect(sidebar.logic.state.width).toBe(700);
  });

  it("resizes with touch", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    sidebar.logic.startResizing();
    const preventDefault = vi.fn();

    sidebar.logic.resizeTouch({
      touches: [],
      changedTouches: [{ clientX: window.innerWidth - 500 }],
      preventDefault,
    } as never);
    await sidebar.logic.stopResizing();

    expect(preventDefault).toHaveBeenCalled();
    expect(sidebar.logic.state.width).toBe(500);
  });

  it("does not save the width of a host that lays out the sidebar or of an invalid extension", async () => {
    const hosted = createSidebar({ onHostLayoutUpdate: vi.fn() });
    await hosted.logic.initialize();
    hosted.logic.startResizing();
    hosted.logic.resize(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 500 }),
    );
    await hosted.logic.stopResizing();
    expect(hosted.logic.state.width).toBe(500);
    expect(
      hosted.settingsPlugin.updateSidebarModeLocalConfig,
    ).not.toHaveBeenCalled();

    const invalid = createSidebar();
    invalid.globalLogic.checkExtensionValidity.mockReturnValue(true);
    await invalid.logic.initialize();
    invalid.logic.startResizing();
    invalid.logic.resize(
      new MouseEvent("mousemove", { clientX: window.innerWidth - 500 }),
    );
    await invalid.logic.stopResizing();
    expect(
      invalid.settingsPlugin.updateSidebarModeLocalConfig,
    ).not.toHaveBeenCalled();
  });

  it("ends the resize when the sidebar disconnects", async () => {
    const onResizeEnd = vi.fn();
    const sidebar = createSidebar({ onResizeEnd });
    await sidebar.logic.initialize();
    sidebar.logic.startResizing();

    sidebar.logic.disconnect();

    expect(sidebar.logic.state.isResizing).toBe(false);
    expect(onResizeEnd).toHaveBeenCalledWith(undefined);
    expect(document.body.style.cursor).toBe("");
  });

  it("resizes with the keyboard inside the limits", async () => {
    const onResizeStart = vi.fn();
    const onResizeEnd = vi.fn();
    const sidebar = createSidebar({
      initialWidth: 500,
      maxWidth: 800,
      onResizeStart,
      onResizeEnd,
    });
    await sidebar.logic.initialize();
    const press = (key: string) => {
      const event = { key, preventDefault: vi.fn() };
      sidebar.logic.resizeFromKeyboard(event);
      return event;
    };

    press("ArrowLeft");
    expect(sidebar.logic.state.width).toBe(524);
    press("ArrowRight");
    press("ArrowRight");
    expect(sidebar.logic.state.width).toBe(476);
    press("Home");
    expect(sidebar.logic.state.width).toBe(SIDEBAR_MIN_WIDTH);
    press("End");
    expect(sidebar.logic.state.width).toBe(800);
    expect(onResizeEnd).toHaveBeenLastCalledWith(800);
    expect(onResizeStart).toHaveBeenCalledTimes(5);

    expect(press("End").preventDefault).toHaveBeenCalled();
    expect(onResizeStart).toHaveBeenCalledTimes(5);
    expect(press("a").preventDefault).not.toHaveBeenCalled();
  });
});

describe("SidebarLogic host layout", () => {
  const html = document.documentElement;

  it("lays out the page beside the open sidebar", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    expect(html.classList.contains("memex-side-by-side")).toBe(false);

    await sidebar.logic.setMode("sidebar");
    sidebar.logic.updateHostLayout("sidepanel", 500);
    expect(html.style.getPropertyValue("--memex-sidebar-width")).toBe("500px");
    expect(html.classList.contains("memex-side-by-side")).toBe(true);

    sidebar.logic.updateHostLayout("overlay");
    expect(html.style.getPropertyValue("--memex-sidebar-width")).toBe("500px");
    expect(html.classList.contains("memex-side-by-side")).toBe(false);

    await sidebar.logic.setMode("default");
    sidebar.logic.updateHostLayout("sidepanel");
    expect(html.style.getPropertyValue("--memex-sidebar-width")).toBe("");
    expect(html.classList.contains("memex-side-by-side")).toBe(false);
  });

  it("uses the sidebar width, then the minimum width", async () => {
    const sidebar = createSidebar({ initialWidth: 500 });
    await sidebar.logic.initialize();
    await sidebar.logic.setMode("sidebar");

    sidebar.logic.updateHostLayout("sidepanel");
    expect(html.style.getPropertyValue("--memex-sidebar-width")).toBe(
      `${SIDEBAR_MIN_WIDTH}px`,
    );

    sidebar.logic.resizeFromKeyboard({ key: "ArrowLeft", preventDefault() {} });
    sidebar.logic.updateHostLayout("sidepanel");
    expect(html.style.getPropertyValue("--memex-sidebar-width")).toBe("524px");
  });

  it("gives the layout to a host that lays out the sidebar", async () => {
    const onHostLayoutUpdate = vi.fn();
    const sidebar = createSidebar({ onHostLayoutUpdate });
    await sidebar.logic.initialize();
    expect(onHostLayoutUpdate).not.toHaveBeenCalled();
    await sidebar.logic.setMode("sidebar");

    sidebar.logic.updateHostLayout("sidepanel", 500);
    sidebar.logic.disconnect();

    expect(onHostLayoutUpdate.mock.calls).toEqual([
      [{ displayMode: "sidepanel", width: 500, sidebarMode: "sidebar" }],
      [
        {
          displayMode: "overlay",
          width: SIDEBAR_MIN_WIDTH,
          sidebarMode: "sidebar",
        },
      ],
    ]);
    expect(html.classList.contains("memex-side-by-side")).toBe(false);
  });

  it("leaves the layout of Obsidian alone", async () => {
    const onHostLayoutUpdate = vi.fn();
    const sidebar = createSidebar({
      hostEnvironment: "obsidian",
      onHostLayoutUpdate,
    });
    await sidebar.logic.initialize();

    sidebar.logic.updateHostLayout("sidepanel", 500);

    expect(onHostLayoutUpdate).not.toHaveBeenCalled();
    expect(html.style.getPropertyValue("--memex-sidebar-width")).toBe("");
  });
});
