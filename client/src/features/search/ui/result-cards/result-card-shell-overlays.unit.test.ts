// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  annotation,
  fire,
  mountResultCard,
  video,
} from "./test-result-card-shell";

describe("tag picker of a card", () => {
  it("opens at its trigger, loads the module and caches the entity", async () => {
    const addContentEntitiesToCache = vi.fn();
    const { logic, find, modules } = await mountResultCard({
      addContentEntitiesToCache,
    });
    const button = find("button");
    logic.openActionMenu();
    fire(button, "click", logic.handleTagMenuClick, { on: button });
    expect(logic.state).toMatchObject({
      isTagPickerOpen: true,
      isActionMenuOpen: false,
      tagPickerAnchor: "button",
      resolvedTagPickerPlacement: "left-start",
    });
    expect(logic.state.resolvedTagPickerTarget).toBe(button);
    expect(modules.tagPicker).toHaveBeenCalled();
    expect(addContentEntitiesToCache).toHaveBeenCalledExactlyOnceWith([video]);
    logic.setTagPickerSurfaceElement(find("content"));
    logic.closeTagPicker();
    expect(logic.state).toMatchObject({
      isTagPickerOpen: false,
      resolvedTagPickerTarget: null,
      tagPickerSurfaceElement: null,
    });
  });

  it("caches nothing for an entity that the caches have", async () => {
    const addContentEntitiesToCache = vi.fn();
    const { logic } = await mountResultCard({
      addContentEntitiesToCache,
      rawContentEntitiesById: { [video.id]: video as never },
    });
    logic.runTagAction();
    expect(addContentEntitiesToCache).not.toHaveBeenCalled();
  });

  it("opens from the action sheet with the touch module", async () => {
    const { logic, modules } = await mountResultCard({
      usesTouchOverlays: true,
    });
    logic.openMobileActionSheet();
    logic.handleOpenMobileTagPicker();
    expect(logic.state).toMatchObject({
      isMobileActionSheetOpen: false,
      isTagPickerOpen: true,
    });
    expect(modules.touchTagPicker).toHaveBeenCalled();
    expect(modules.tagPicker).not.toHaveBeenCalled();
  });

  it("follows the anchor while it is open", async () => {
    const { logic, find } = await mountResultCard();
    logic.setFirstTagPillElement(find("tag"));
    logic.updateResolvedTagPickerTarget(true, "footer");
    expect(logic.state.resolvedTagPickerTarget).toBe(find("tag"));
    expect(logic.state.resolvedTagPickerPlacement).toBe("bottom-start");
    logic.updateResolvedTagPickerTarget(false);
    expect(logic.state.resolvedTagPickerTarget).toBeNull();
  });
});

describe("action menu and editors of a card", () => {
  it("mounts the menu in the same task as the first hover and reports a failed load", async () => {
    const flushSync = vi.fn((callback: () => void) => callback());
    const { logic, modules, reportedErrors } = await mountResultCard({
      flushSync,
    });
    modules.actionMenu.mockRejectedValueOnce(new Error("offline"));
    logic.armActionMenu();
    expect(logic.state.isActionMenuArmed).toBe(true);
    logic.armActionMenu();
    expect(flushSync).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(reportedErrors).toMatchObject([
        {
          context: "result-card:preload-action-menu",
          error: { message: "offline" },
        },
      ]),
    );
  });

  it("follows the menu trigger only while the menu is open", async () => {
    const { logic, find } = await mountResultCard();
    logic.setActionMenuTriggerElement(find("button"));
    expect(logic.state.actionMenuTriggerElement).toBeNull();
    expect(
      fire(find("button"), "click", logic.handleActionMenuTriggerClick)
        .isStopped,
    ).toBe(true);
    expect(logic.state.isActionMenuOpen).toBe(true);
    expect(logic.state.actionMenuTriggerElement).toBe(find("button"));
    logic.setActionMenuTriggerElement(find("select"));
    expect(logic.state.actionMenuTriggerElement).toBe(find("select"));
    logic.openTemplateEditor();
    expect(logic.state).toMatchObject({
      isActionMenuOpen: false,
      isTemplateEditorOpen: true,
    });
    logic.closeTemplateEditor();
    expect(logic.state.isTemplateEditorOpen).toBe(false);
  });

  it("loads the interactive modules on hover, focus and selection", async () => {
    const { logic, modules, inputs } = await mountResultCard();
    expect(modules.actionMenu).not.toHaveBeenCalled();
    logic.receiveInputs({ ...inputs, isSelected: true });
    expect(modules.actionMenu).toHaveBeenCalledTimes(1);
    logic.setResultCardHovered(true);
    expect(logic.plugins.hoverControls.state.isHovered).toBe(true);
    expect(modules.actionMenu).toHaveBeenCalledTimes(2);
    logic.setResultCardHovered(false);
    logic.handleCardFocus();
    expect(modules.actionMenu).toHaveBeenCalledTimes(3);
    const selected = await mountResultCard({
      entity: annotation,
      isSelected: true,
      usesTouchOverlays: true,
    });
    expect(selected.modules.actionSheet).toHaveBeenCalled();
  });
});

describe("action sheet of a card", () => {
  it("closes on its backdrop after 180 ms and swallows the click below it", async () => {
    vi.useFakeTimers();
    const { logic, find } = await mountResultCard();
    const backdrop = find("content");
    const press = (target: string) =>
      fire(find(target), "click", logic.handleMobileSheetBackdropPress, {
        on: backdrop,
      });
    const clickBelow = () => {
      document.addEventListener("click", logic.suppressUnderlyingClick, true);
      const { isPrevented } = fire(find("plain"), "click", () => {});
      document.removeEventListener(
        "click",
        logic.suppressUnderlyingClick,
        true,
      );
      return isPrevented;
    };
    logic.openMobileActionSheet();
    vi.advanceTimersByTime(179);
    press("content");
    vi.advanceTimersByTime(1);
    press("text");
    expect(logic.state.isMobileActionSheetOpen).toBe(true);
    press("content");
    expect(logic.state).toMatchObject({
      isMobileActionSheetOpen: false,
      isSuppressingUnderlyingClick: true,
    });
    expect(clickBelow()).toBe(true);
    vi.advanceTimersByTime(400);
    expect(logic.state.isSuppressingUnderlyingClick).toBe(false);
    expect(clickBelow()).toBe(false);
  });

  it("follows a downward swipe and closes after more than 90 px", async () => {
    const { logic } = await mountResultCard();
    const touch = (clientY: number) => ({ touches: [{ clientY }] }) as never;
    const swipe = (distance: number) => {
      logic.handleMobileSheetTouchStart(touch(100));
      logic.handleMobileSheetTouchMove(touch(100 + distance));
      const offset = logic.state.mobileSheetDragOffset;
      logic.handleMobileSheetTouchEnd();
      expect(logic.state.mobileSheetDragOffset).toBe(0);
      return offset;
    };
    logic.openMobileActionSheet();
    expect(swipe(-20)).toBe(0);
    expect(swipe(90)).toBe(90);
    expect(logic.state.isMobileActionSheetOpen).toBe(true);
    expect(swipe(91)).toBe(91);
    expect(logic.state.isMobileActionSheetOpen).toBe(false);
    logic.handleMobileSheetTouchMove(touch(300));
    expect(logic.state.mobileSheetDragOffset).toBe(0);
  });
});

describe("tag row of a card", () => {
  /** Reports the size of each observed element at once and until it is unobserved, as the browser does. */
  const stubResizeObserver = (heights: Map<Element, number>) => {
    const observers = new Set<{ notify: () => void }>();
    class TestResizeObserver {
      private readonly elements = new Set<Element>();
      constructor(private readonly callback: ResizeObserverCallback) {
        observers.add(this);
      }
      observe = (element: Element) => {
        this.elements.add(element);
      };
      unobserve = (element: Element) => {
        this.elements.delete(element);
      };
      disconnect = () => {
        this.elements.clear();
      };
      notify = () => {
        const entries = [...this.elements].map((target) => ({
          target,
          borderBoxSize: [{ blockSize: heights.get(target) ?? 0 }],
          contentRect: { width: 1, height: heights.get(target) ?? 0 },
        }));
        if (entries.length > 0) {
          this.callback(entries as never, this as never);
        }
      };
    }
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    return () => {
      for (const observer of observers) observer.notify();
    };
  };

  it("reports a changed row height only for wrapped streamed tags", async () => {
    const { logic, card, find } = await mountResultCard();
    const heights = new Map<Element, number>([
      [find("tag"), 24],
      [card, 24],
    ]);
    const notifyResize = stubResizeObserver(heights);
    const onResultCardHeightMayChange = vi.fn();
    const params = {
      heightMeasurementKey: "key",
      pendingTagCount: 0,
      isBrowseResult: true,
      isGrid: true,
      onResultCardHeightMayChange,
    };
    logic.syncTagRowLayout({ ...params, pendingTagCount: 1 });
    expect(onResultCardHeightMayChange).not.toHaveBeenCalled();
    // Without a tag, the row has no height.
    logic.syncTagRowLayout(params);
    logic.syncTagRowLayout(params);
    expect(onResultCardHeightMayChange).toHaveBeenCalledOnce();
    logic.setFirstTagPillElement(find("tag"));
    const stop = logic.syncTagRowLayout(params);
    notifyResize();
    notifyResize();
    expect(onResultCardHeightMayChange).toHaveBeenCalledTimes(2);
    heights.set(card, 48);
    notifyResize();
    expect(onResultCardHeightMayChange).toHaveBeenCalledTimes(3);
    expect(onResultCardHeightMayChange).toHaveBeenLastCalledWith("key", "tags");
    stop?.();
    heights.set(card, 24);
    notifyResize();
    expect(onResultCardHeightMayChange).toHaveBeenCalledTimes(3);
    logic.syncTagRowLayout({ ...params, isGrid: false });
    expect(onResultCardHeightMayChange).toHaveBeenLastCalledWith("key");
    vi.unstubAllGlobals();
  });
});
