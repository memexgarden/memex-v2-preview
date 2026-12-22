// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ACTION_RIBBON_ORDER,
  type ActionRibbonItemId,
} from "@app/common/features/users/types";
import { createSidebar } from "./test-sidebar";
import {
  ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS,
  SIDEBAR_MIN_WIDTH,
} from "./sidebar-constants";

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

function clickEvent() {
  return { preventDefault: vi.fn(), stopPropagation: vi.fn() };
}

/** Ribbon buttons 40 px wide with 8 px between them, as the ribbon lays them out. */
function ribbonButtons(ids: ActionRibbonItemId[]) {
  const group = document.createElement("div");
  const buttons = ids.map((id, index) => {
    const button = document.createElement("button");
    button.dataset.actionRibbonId = id;
    Object.defineProperties(button, {
      offsetLeft: { value: index * 48 },
      offsetWidth: { value: 40 },
    });
    button.setPointerCapture = vi.fn();
    button.hasPointerCapture = vi.fn(() => true);
    button.releasePointerCapture = vi.fn();
    button.animate = vi.fn() as never;
    group.appendChild(button);
    return button;
  });
  document.body.appendChild(group);
  return buttons;
}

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

describe("SidebarLogic action ribbon reorder", () => {
  const visibleOrder = DEFAULT_ACTION_RIBBON_ORDER.slice(0, 3);

  it("moves a button by drag and saves the new order", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const [first] = ribbonButtons(visibleOrder);
    const pointer = { button: 0, pointerId: 7, currentTarget: first };

    sidebar.logic.pointerDownActionRibbonItem(
      { ...pointer, clientX: 10 },
      visibleOrder[0],
      [...DEFAULT_ACTION_RIBBON_ORDER],
      visibleOrder,
    );
    sidebar.logic.pointerMoveActionRibbonItem({ ...pointer, clientX: 70 });

    const movedOrder = [
      visibleOrder[1],
      visibleOrder[0],
      ...DEFAULT_ACTION_RIBBON_ORDER.slice(2),
    ];
    expect(sidebar.logic.state.isActionRibbonDragging).toBe(true);
    expect(sidebar.logic.state.actionRibbonOrder).toEqual(movedOrder);

    sidebar.logic.endActionRibbonItemPointer({ ...pointer, clientX: 70 });

    await vi.waitFor(() =>
      expect(sidebar.logic.state.actionRibbonOrder).toBeUndefined(),
    );
    expect(
      sidebar.bgModules.settings.updateActionRibbonOrder,
    ).toHaveBeenCalledWith(movedOrder);
    expect(sidebar.logic.state.isActionRibbonDragging).toBe(false);
    expect(first.style.transform).toBe("");
  });

  it("puts the dragged button back when the sidebar disconnects during a drag", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const [first] = ribbonButtons(visibleOrder);
    const pointer = { button: 0, pointerId: 7, currentTarget: first };
    sidebar.logic.pointerDownActionRibbonItem(
      { ...pointer, clientX: 10 },
      visibleOrder[0],
      [...DEFAULT_ACTION_RIBBON_ORDER],
      visibleOrder,
    );
    sidebar.logic.pointerMoveActionRibbonItem({ ...pointer, clientX: 70 });
    expect(first.style.position).toBe("relative");

    sidebar.logic.disconnect();

    expect(first.style.position).toBe("");
    expect(first.style.transform).toBe("");
    sidebar.logic.endActionRibbonItemPointer({ ...pointer, clientX: 70 });
    expect(
      sidebar.bgModules.settings.updateActionRibbonOrder,
    ).not.toHaveBeenCalled();
  });

  it("ignores a press of another button and a move of another pointer", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const [first] = ribbonButtons(visibleOrder);

    sidebar.logic.pointerDownActionRibbonItem(
      { button: 2, pointerId: 7, clientX: 10, currentTarget: first },
      visibleOrder[0],
      [...DEFAULT_ACTION_RIBBON_ORDER],
      visibleOrder,
    );
    sidebar.logic.pointerMoveActionRibbonItem({
      button: 0,
      pointerId: 7,
      clientX: 70,
      currentTarget: first,
    });
    sidebar.logic.pointerDownActionRibbonItem(
      { button: 0, pointerId: 7, clientX: 10, currentTarget: first },
      visibleOrder[0],
      [...DEFAULT_ACTION_RIBBON_ORDER],
      visibleOrder,
    );
    sidebar.logic.pointerMoveActionRibbonItem({
      button: 0,
      pointerId: 8,
      clientX: 70,
      currentTarget: first,
    });

    expect(sidebar.logic.state.isActionRibbonDragging).toBe(false);
    expect(sidebar.logic.state.actionRibbonOrder).toBeUndefined();
  });

  it("logs a failed save of the order and shows the saved order again", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const error = new Error("Failed to fetch");
    sidebar.bgModules.settings.updateActionRibbonOrder.mockRejectedValue(error);

    sidebar.logic.previewActionRibbonOrder(
      [...DEFAULT_ACTION_RIBBON_ORDER],
      [visibleOrder[2], visibleOrder[0], visibleOrder[1]],
    );
    await sidebar.logic.finishActionRibbonReorder();

    expect(sidebar.logger.error).toHaveBeenCalledWith(
      "Failed to persist action ribbon order",
      { error },
    );
    expect(sidebar.logic.state.actionRibbonOrder).toBeUndefined();
  });

  it("logs a failed save of the order also after the page closes", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const save = Promise.withResolvers<undefined>();
    sidebar.bgModules.settings.updateActionRibbonOrder.mockReturnValue(
      save.promise,
    );
    const error = new Error("Failed to fetch");

    sidebar.logic.previewActionRibbonOrder(
      [...DEFAULT_ACTION_RIBBON_ORDER],
      [visibleOrder[2], visibleOrder[0], visibleOrder[1]],
    );
    const finished = sidebar.logic.finishActionRibbonReorder();
    await sidebar.logic.cleanup();
    save.reject(error);
    await finished;

    expect(sidebar.logger.error).toHaveBeenCalledWith(
      "Failed to persist action ribbon order",
      { error },
    );
  });

  it("shows the saved order again when the save ends while the page reloads", async () => {
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    sidebar.logic.disconnect();

    sidebar.logic.previewActionRibbonOrder(
      [...DEFAULT_ACTION_RIBBON_ORDER],
      [visibleOrder[2], visibleOrder[0], visibleOrder[1]],
    );
    await sidebar.logic.finishActionRibbonReorder();

    expect(sidebar.logic.state.actionRibbonOrder).toBeUndefined();
  });

  it("suppresses the click that ends a drag for a short time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sidebar = createSidebar();
    await sidebar.logic.initialize();
    const onClick = vi.fn();

    sidebar.logic.startActionRibbonReorder();
    expect(sidebar.logic.state.isActionRibbonDragging).toBe(true);
    await sidebar.logic.finishActionRibbonReorder();
    const suppressed = clickEvent();
    sidebar.logic.clickActionRibbonButton(suppressed, onClick);
    expect(suppressed.preventDefault).toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();

    const next = clickEvent();
    sidebar.logic.clickActionRibbonButton(next, onClick);
    expect(onClick).toHaveBeenCalledWith(next);
    expect(next.stopPropagation).toHaveBeenCalled();
    expect(next.preventDefault).not.toHaveBeenCalled();

    sidebar.logic.startActionRibbonReorder();
    await sidebar.logic.finishActionRibbonReorder();
    vi.advanceTimersByTime(ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS);
    expect(sidebar.logic.consumeActionRibbonClickSuppression()).toBe(false);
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
