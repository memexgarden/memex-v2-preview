// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ACTION_RIBBON_ORDER,
  type ActionRibbonItemId,
} from "@app/common/features/users/types";
import { createSidebar } from "./test-sidebar";
import { ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS } from "./sidebar-constants";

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
