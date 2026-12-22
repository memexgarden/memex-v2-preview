// @vitest-environment happy-dom
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ExtUIEvent } from "@/ui-scripts/types";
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

function useFakeTimers() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

describe("Sidebar view menus", () => {
  it("opens the menu at the requested position and closes the tag picker", async () => {
    const { logic, view, events } = await createView();
    await logic.openTagPicker();
    expect(logic.state.isTagPickerOpen).toBe(true);

    await events.emit({
      type: "sidebarMenuOpenRequested",
      triggerViewportY: 120,
    });

    expect(logic.state.isTagPickerOpen).toBe(false);
    expect(view.state).toMatchObject({
      isSidebarMenuOpen: true,
      menuTriggerViewportY: 120,
      hasMountedSidebarMenuOverlay: true,
    });

    view.toggleSidebarMenu(120);

    expect(view.state).toMatchObject({
      isSidebarMenuOpen: false,
      menuTriggerViewportY: null,
      hasMountedSidebarMenuOverlay: true,
    });
  });

  it("closes the menu when the sidebar hides, not when the ribbon opens the sidebar", async () => {
    const { logic, view } = await createView();
    await logic.setMode("ribbon");
    view.setSidebarMenuOpen(true);

    await logic.setMode("sidebar");
    expect(view.state.isSidebarMenuOpen).toBe(true);

    await logic.setMode("default");
    expect(view.state.isSidebarMenuOpen).toBe(false);
  });

  it("keeps the ribbon while the menu is open and closes it after the pointer leaves", async () => {
    useFakeTimers();
    const { logic, view } = await createView({
      sidebarInputs: { ribbonCloseDelayMs: 100 },
    });
    view.openActionRibbon();
    expect(logic.state.mode).toBe("ribbon");

    view.handleRibbonMouseLeave();
    view.setSidebarMenuOpen(true);
    vi.advanceTimersByTime(100);
    expect(logic.state.mode).toBe("ribbon");

    view.handleRibbonMouseLeave();
    vi.advanceTimersByTime(100);
    expect(logic.state.mode).toBe("ribbon");

    view.setSidebarMenuOpen(false);
    view.handleRibbonMouseLeave();
    view.handleRibbonMouseEnter();
    vi.advanceTimersByTime(100);
    expect(logic.state.mode).toBe("ribbon");

    logic.startActionRibbonReorder();
    view.handleRibbonMouseLeave();
    vi.advanceTimersByTime(100);
    expect(logic.state.mode).toBe("ribbon");
    logic.finishActionRibbonReorder();

    view.handleRibbonMouseLeave();
    vi.advanceTimersByTime(100);
    expect(logic.state.mode).toBe("default");
  });

  it("closes the other sheets before it opens the tools sheet", async () => {
    const { logic, view } = await createView();
    await logic.setMode("sidebar");
    view.setSidebarMenuOpen(true);
    view.setMoreMenuOpen(true);

    view.toggleToolsSheet();

    expect(view.state).toMatchObject({
      isToolsSheetOpen: true,
      isSidebarMenuOpen: false,
      isMoreMenuOpen: false,
    });
    expect(logic.state.mode).toBe("default");

    view.toggleToolsSheet();
    expect(view.state.isToolsSheetOpen).toBe(false);

    await logic.setMode("sidebar");
    await logic.openTagPicker();
    view.toggleToolsSheet();
    expect(logic.state.isTagPickerOpen).toBe(false);
    expect(logic.state.mode).toBe("sidebar");
  });

  it("closes the open sidebar with the more button, and toggles the menu otherwise", async () => {
    const { logic, view } = await createView();
    await logic.setMode("sidebar");

    view.toggleMoreMenuOrCloseSidebar();
    expect(logic.state.mode).toBe("default");
    expect(view.state.isMoreMenuOpen).toBe(false);

    view.toggleMoreMenuOrCloseSidebar();
    expect(view.state.isMoreMenuOpen).toBe(true);
  });

  it("saves the default highlight color and closes the color picker", async () => {
    const { view, settingsPlugin } = await createView();
    view.toggleAutoHighlightColorPicker();
    expect(view.state.isAutoHighlightColorPickerOpen).toBe(true);

    view.selectAutoHighlightColor(3);

    expect(view.state.isAutoHighlightColorPickerOpen).toBe(false);
    expect(
      settingsPlugin.updateHighlightDefaultColorLocal,
    ).toHaveBeenCalledWith(3);
  });
});

describe("Sidebar activation intro", () => {
  it("ends when the sidebar leaves its default mode, and can show again after it no longer applied", async () => {
    const { logic, view, changeInputs } = await createView({
      shouldShowActivationIntro: true,
    });
    expect(view.state.hasDismissedActivationIntro).toBe(false);

    await logic.setMode("ribbon");
    expect(view.state.hasDismissedActivationIntro).toBe(true);
    await logic.setMode("default");
    expect(view.state.hasDismissedActivationIntro).toBe(true);

    changeInputs({ shouldShowActivationIntro: false });
    expect(view.state.hasDismissedActivationIntro).toBe(false);
  });

  it("does not show over a sidebar that is already open", async () => {
    const { logic, view, changeInputs } = await createView();
    await logic.setMode("sidebar");
    expect(view.state.hasDismissedActivationIntro).toBe(false);

    changeInputs({ shouldShowActivationIntro: true });

    expect(view.state.hasDismissedActivationIntro).toBe(true);
  });

  it("ends and shows the ribbon when the pointer reaches the trigger corner", async () => {
    const { logic, view } = await createView({
      shouldShowActivationIntro: true,
    });
    const moveTo = (clientX: number, clientY: number) =>
      view.handleActivationIntroPointerMove(
        new MouseEvent("mousemove", { clientX, clientY }),
        "small",
        "bottom",
      );

    moveTo(window.innerWidth - 37, window.innerHeight);
    moveTo(window.innerWidth, window.innerHeight - 37);
    expect(view.state.hasDismissedActivationIntro).toBe(false);
    expect(logic.state.mode).toBe("default");

    moveTo(window.innerWidth - 36, window.innerHeight - 36);
    expect(view.state.hasDismissedActivationIntro).toBe(true);
    expect(logic.state.mode).toBe("ribbon");
  });

  it("is not dismissed while it does not apply", async () => {
    const { view } = await createView();

    view.handleRibbonMouseEnter();

    expect(view.state.hasDismissedActivationIntro).toBe(false);
  });
});

describe("Sidebar optimistic display mode", () => {
  const toggle = {
    type: "dashboardSidebarDisplayModeToggleRequested",
  } as const;

  it("shows the other mode at once and gives way to a changed setting", async () => {
    const { view, events, changeInputs } = await createView({
      configuredSidebarMode: "sideBySide",
    });

    await events.emit(toggle);
    expect(view.state.optimisticSidebarMode).toBe("overlay");
    await events.emit(toggle);
    expect(view.state.optimisticSidebarMode).toBe("sideBySide");

    changeInputs({ defaultSidebarMode: "overlay" });
    expect(view.state.optimisticSidebarMode).toBe("sideBySide");
    changeInputs({ configuredSidebarMode: "overlay" });
    expect(view.state.optimisticSidebarMode).toBeNull();

    await events.emit(toggle);
    changeInputs({ defaultSidebarMode: "sideBySide" });
    expect(view.state.optimisticSidebarMode).toBeNull();
  });

  it("follows the layout of the device in place of the setting", async () => {
    const { view, events, changeInputs } = await createView({
      shouldUseSideBySideMobileBrowserLayout: true,
    });

    await events.emit(toggle);
    expect(view.state.optimisticSidebarMode).toBe("overlay");

    changeInputs({
      shouldUseSideBySideMobileBrowserLayout: false,
      useMobileActionBarLayout: true,
    });
    await events.emit(toggle);
    await events.emit(toggle);
    expect(view.state.optimisticSidebarMode).toBe("sideBySide");
  });

  it("docks or floats the sidebar in the chosen layout", async () => {
    const { logic, view, settingsPlugin } = await createView();
    await logic.openTagPicker();

    view.selectSidebarLayout("floating");
    expect(logic.state.isTagPickerOpen).toBe(false);
    expect(logic.state.isFloating).toBe(true);
    expect(view.state.optimisticSidebarMode).toBeNull();
    await vi.waitFor(() =>
      expect(logic.state.setAskAiDisplayState).toBe("success"),
    );

    view.selectSidebarLayout("sideBySide");
    expect(logic.state.isFloating).toBe(false);
    expect(view.state.optimisticSidebarMode).toBe("sideBySide");
    expect(logic.state.displayMode).toBe("sidepanel");
    expect(settingsPlugin.updateSidebarModeLocalConfig).toHaveBeenCalledWith({
      mode: "sideBySide",
    });
  });
});

describe("Sidebar view events and inputs", () => {
  it("listens only to the current event channel", async () => {
    const { view, events, changeInputs } = await createView();
    const nextEvents = new EventEmitter<ExtUIEvent>();
    changeInputs({ events: nextEvents });

    await events.emit({ type: "sidebarMenuOpenRequested" });
    expect(view.state.isSidebarMenuOpen).toBe(false);

    await nextEvents.emit({ type: "sidebarMenuOpenRequested" });
    expect(view.state.isSidebarMenuOpen).toBe(true);
  });
});

describe("Sidebar Dashboard mount", () => {
  it("mounts the Dashboard on the first open and keeps it", async () => {
    const { logic, view } = await createView();
    expect(view.state.hasMountedDashboard).toBe(false);

    await logic.setMode("sidebar");
    expect(view.state.hasMountedDashboard).toBe(true);

    await logic.setMode("default");
    expect(view.state.hasMountedDashboard).toBe(true);
  });

  it("waits until the page content is loaded", async () => {
    const { logic, view, changeInputs } = await createView({
      showContentLoadingState: true,
    });
    await logic.setMode("sidebar");
    expect(view.state.hasMountedDashboard).toBe(false);

    changeInputs({ showContentLoadingState: false });
    expect(view.state.hasMountedDashboard).toBe(true);
  });

  it("mounts the Dashboard for the settings while the sidebar stays closed", async () => {
    const { logic, view } = await createView();

    view.openSettingsFromMenu();
    await vi.waitFor(() => expect(view.state.hasMountedDashboard).toBe(true));

    expect(logic.state.mode).toBe("default");
  });
});

describe("Sidebar open animation", () => {
  it("keeps the previous open state until each animation ends", async () => {
    useFakeTimers();
    const { logic, view } = await createView();
    expect(view.state.previousSidebarOpen).toBeNull();

    await logic.setMode("sidebar");
    expect(view.state.previousSidebarOpen).toBe(true);

    await logic.setMode("default");
    vi.advanceTimersByTime(199);
    expect(view.state.previousSidebarOpen).toBe(true);
    vi.advanceTimersByTime(1);
    expect(view.state.previousSidebarOpen).toBe(false);

    await logic.setMode("sidebar");
    vi.advanceTimersByTime(249);
    expect(view.state.previousSidebarOpen).toBe(false);
    vi.advanceTimersByTime(1);
    expect(view.state.previousSidebarOpen).toBe(true);
  });

  it("does not animate a sidebar that is open from the start", async () => {
    const { view } = await createView({
      sidebarInputs: { forceInitialSidebarOpen: true },
    });

    expect(view.state).toMatchObject({
      previousSidebarOpen: true,
      hasMountedDashboard: true,
    });
  });

  it("does not animate a sidebar that its host closes while it starts", async () => {
    const events = new EventEmitter<ExtUIEvent>();
    const { logic, view } = await createView({
      sidebarInputs: {
        events,
        hostEnvironment: "obsidian",
        onInitialized: () => events.emitDetached({ type: "sidebarClose" }),
      },
    });

    expect(logic.state.mode).toBe("default");
    expect(view.state.previousSidebarOpen).toBe(false);
  });

  it("counts the tag picker as an open sidebar on a phone only", async () => {
    useFakeTimers();
    const { logic, view, changeInputs } = await createView();
    await logic.setMode("sidebar");
    await logic.setMode("default");
    vi.advanceTimersByTime(200);
    const opening = logic.openTagPicker();
    await vi.advanceTimersByTimeAsync(0);
    await opening;
    vi.advanceTimersByTime(250);
    expect(view.state.previousSidebarOpen).toBe(false);

    changeInputs({ useMobileActionBarLayout: true });
    vi.advanceTimersByTime(250);
    expect(view.state.previousSidebarOpen).toBe(true);
  });
});

describe("Sidebar view cleanup", () => {
  it("stops the animation, the events and the sidebar state until it starts again", async () => {
    useFakeTimers();
    const { logic, view, events, start, stop, changeInputs } = await createView(
      { configuredSidebarMode: "sideBySide" },
    );
    await logic.setMode("sidebar");
    view.setOptimisticSidebarMode("overlay");
    await logic.setMode("default");

    expect(vi.getTimerCount()).toBe(1);

    await stop();
    expect(vi.getTimerCount()).toBe(0);
    await events.emit({ type: "sidebarMenuOpenRequested" });
    expect(view.state).toMatchObject({
      previousSidebarOpen: true,
      isSidebarMenuOpen: false,
      optimisticSidebarMode: "overlay",
      hasMountedDashboard: true,
    });

    // The owning hook starts a hidden sidebar again, then gives the inputs of
    // that commit at once.
    const started = start();
    changeInputs({ configuredSidebarMode: "overlay" });
    await started;
    expect(view.state.optimisticSidebarMode).toBeNull();

    await events.emit({ type: "sidebarMenuOpenRequested" });
    expect(view.state.isSidebarMenuOpen).toBe(true);
    await logic.setMode("hidden");
    expect(view.state.isSidebarMenuOpen).toBe(false);
  });
});
