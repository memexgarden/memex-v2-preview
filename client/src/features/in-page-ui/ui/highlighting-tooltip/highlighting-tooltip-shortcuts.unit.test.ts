// @vitest-environment happy-dom
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { DEFAULT_AGENT_CHAT_EDITOR_ID } from "@/features/core/ui/components/shared-composer/types";
import { hasShortcutSelection } from "./shortcut-consumers";
import {
  clearDocument,
  createTooltip,
  flush,
  keyDown,
  keyUp,
  mouseUp,
  PAGE_ID,
  PAGE_URL,
  selectText,
} from "./test-highlighting-tooltip";

const shortcut = (shortcutId: string) =>
  ({ type: "shortcutTriggered", shortcutId }) as never;

const highlightTooltipConfig = (tooltip: ReturnType<typeof createTooltip>) =>
  tooltip.settings.inpageUi.find((item) => item.id === "highlightTooltip")!
    .config;

function startPdfImageSelection(
  tooltip: ReturnType<typeof createTooltip>,
  selectionId = "pdf-selection-1",
) {
  return tooltip.events.emit({
    type: "pdfImageSelectionStarted",
    selectionId,
    rect: { x: 10, y: 20, width: 100, height: 50 },
  } as never);
}

function pointerDown(
  x: number,
  y: number,
  target: EventTarget = document.body,
) {
  const event = new MouseEvent("pointerdown", {
    bubbles: true,
    clientX: x,
    clientY: y,
  });
  target.dispatchEvent(event);
}

describe("HighlightingTooltipLogic shortcuts and settings", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("creates a highlight or a note for the selection from a shortcut", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    selectText("Selected words");

    await tooltip.events.emit(shortcut("createHighlight"));
    await vi.waitFor(() =>
      expect(tooltip.globalLogic.saveNoteToPage).toHaveBeenCalledTimes(1),
    );

    selectText("Other words");
    await tooltip.events.emit(shortcut("createAnnotation"));
    await vi.waitFor(() =>
      expect(
        tooltip.eventsOfType("selectorReferenceAddRequested"),
      ).toHaveLength(1),
    );
    expect(tooltip.eventsOfType("selectorReferenceAddRequested")).toEqual([
      {
        type: "selectorReferenceAddRequested",
        selectorId: "selector-2",
        routing: "new-note",
      },
    ]);
    await tooltip.logic.cleanup();
  });

  it.each(["createHighlight", "createAnnotation"])(
    "reports a failed %s shortcut one time",
    async (shortcutId) => {
      const tooltip = createTooltip();
      await tooltip.logic.initialize();
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      onTestFinished(() => {
        process.off("unhandledRejection", unhandled);
      });
      tooltip.highlightAnchoring.addHighlight.mockRejectedValueOnce(
        new Error("offline"),
      );
      selectText("Selected words");

      await tooltip.events.emit(shortcut(shortcutId));
      await vi.waitFor(() =>
        expect(tooltip.eventsOfType("showError")).toHaveLength(1),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(tooltip.errorEvents.emitDetached).toHaveBeenCalledOnce();
      expect(unhandled).not.toHaveBeenCalled();
      await tooltip.logic.cleanup();
    },
  );

  it("turns the tooltip setting off and on from the highlight shortcut without a selection", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);
    await tooltip.logic.handleHighlightClick({ contentId: "selector-9" });
    expect(tooltip.logic.state.isOpen).toBe(true);

    await tooltip.events.emit(shortcut("createHighlight"));
    await vi.waitFor(() => expect(tooltip.logic.state.isOpen).toBe(false));
    expect(
      tooltip.highlightAnchoring.clearHighlightSelection,
    ).toHaveBeenCalledWith("selector-9");
    expect(tooltip.settingsPlugin.updateSettingConfig).toHaveBeenCalledWith(
      "highlightTooltip",
      { enabled: false },
    );
    await tooltip.events.emit(shortcut("createHighlight"));
    expect(tooltip.settingsPlugin.updateSettingConfig).toHaveBeenLastCalledWith(
      "highlightTooltip",
      { enabled: true },
    );
    expect(tooltip.eventsOfType("showSaveNotification")).toEqual([
      {
        type: "showSaveNotification",
        notificationType: "highlightTooltip",
        status: "disabled",
      },
      {
        type: "showSaveNotification",
        notificationType: "highlightTooltip",
        status: "enabled",
      },
    ]);
    expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("toggles the auto highlight mode when the highlight shortcut repeats with Alt held", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();

    keyDown("Alt", { altKey: true });
    await tooltip.events.emit(shortcut("createHighlight"));
    expect(tooltip.settingsPlugin.updateSettingConfig).not.toHaveBeenCalled();
    await tooltip.events.emit(shortcut("createHighlight"));
    expect(tooltip.logic.state.isAutoHighlightActive).toBe(true);
    keyUp("Alt");
    await flush();
    expect(tooltip.settingsPlugin.updateSettingConfig).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("toggles the tooltip setting when Alt is released after one highlight shortcut", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();

    keyDown("Alt", { altKey: true });
    await tooltip.events.emit(shortcut("createHighlight"));
    keyUp("Alt");
    await flush();

    expect(tooltip.settingsPlugin.updateSettingConfig).toHaveBeenCalledWith(
      "highlightTooltip",
      { enabled: false },
    );
    expect(tooltip.logic.state.isAutoHighlightActive).toBe(false);
    await tooltip.logic.cleanup();
  });

  it("toggles the own-notes filter when the note shortcut repeats with Alt held", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();

    await tooltip.events.emit(shortcut("createAnnotation"));
    expect(tooltip.logic.state.showOnlyMyNotes).toBe(false);
    keyDown("Alt", { altKey: true });
    await tooltip.events.emit(shortcut("createAnnotation"));
    expect(tooltip.logic.state.showOnlyMyNotes).toBe(false);
    await tooltip.events.emit(shortcut("createAnnotation"));
    expect(tooltip.logic.state.showOnlyMyNotes).toBe(true);

    await tooltip.events.emit(shortcut("createAnnotation"));
    keyUp("Alt");
    await tooltip.events.emit(shortcut("createAnnotation"));
    keyDown("Alt", { altKey: true });
    await tooltip.events.emit(shortcut("createAnnotation"));
    expect(tooltip.logic.state.showOnlyMyNotes).toBe(true);
    await tooltip.logic.cleanup();
  });

  it("opens search with the selected text or empty", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();

    await tooltip.events.emit(shortcut("search"));
    selectText("  Search words ");
    mouseUp();
    await tooltip.events.emit(shortcut("search"));

    expect(tooltip.eventsOfType("sidebarOpen")).toEqual([
      { type: "sidebarOpen", tab: "search" },
      { type: "sidebarOpen", tab: "search", searchQuery: "Search words" },
    ]);
    expect(document.getSelection()!.rangeCount).toBe(0);
    expect(tooltip.logic.state.isOpen).toBe(false);
    await tooltip.logic.cleanup();
  });

  it("asks AI from the shortcut and ignores shortcuts while the page is not ready", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    selectText("Selected words");
    tooltip.globalState.pageReadyForStorageOps = false;
    await tooltip.events.emit(shortcut("askAI"));
    document.getSelection()!.removeAllRanges();
    await tooltip.events.emit(shortcut("createHighlight"));
    await flush();
    expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();
    expect(tooltip.settingsPlugin.updateSettingConfig).not.toHaveBeenCalled();
    selectText("Selected words");

    tooltip.globalState.pageReadyForStorageOps = true;
    await tooltip.events.emit(shortcut("askAi"));
    expect(tooltip.eventsOfType("sidebarOpen")).toMatchObject([
      { tab: "summarize" },
    ]);
    expect(tooltip.eventsOfType("onboarding_completeSubsteps")).toEqual([]);
    await tooltip.logic.cleanup();
  });

  it("handles a shortcut only in the newest tooltip of the events", async () => {
    const first = createTooltip();
    await first.logic.initialize();
    const second = createTooltip();
    const secondLogic = new (
      first.logic.constructor as new (deps: unknown) => typeof first.logic
    )({
      ...second.deps,
      initialInputs: { events: first.events },
    });
    await secondLogic.initialize();

    await first.events.emit(shortcut("createHighlight"));
    expect(first.settingsPlugin.updateSettingConfig).not.toHaveBeenCalled();
    expect(second.settingsPlugin.updateSettingConfig).toHaveBeenCalledTimes(1);

    await secondLogic.cleanup();
    await first.events.emit(shortcut("createHighlight"));
    expect(first.settingsPlugin.updateSettingConfig).toHaveBeenCalledTimes(1);
    await first.logic.cleanup();
  });

  it("enables the tooltip again for the session", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    tooltip.logic.closeTooltip(false);
    highlightTooltipConfig(tooltip).enabled = false;

    await tooltip.logic.enableHighlightTooltip();

    expect(highlightTooltipConfig(tooltip).enabled).toBe(true);
    expect(tooltip.logic.state.isDisabledForSession).toBe(false);
    expect(tooltip.logic.state.enableTooltipState).toBe("success");
    expect(tooltip.eventsOfType("showSaveNotification")).toEqual([
      {
        type: "showSaveNotification",
        notificationType: "highlightTooltip",
        status: "enabled",
      },
    ]);
    await tooltip.logic.cleanup();
  });

  it("adds the current page to the blocklist once", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    selectText("Selected words");
    mouseUp();

    await tooltip.logic.blockHighlightTooltipOnCurrentPage();
    await tooltip.logic.blockHighlightTooltipOnCurrentPage();

    expect(highlightTooltipConfig(tooltip).blocklist).toEqual([PAGE_URL]);
    expect(tooltip.logic.state.isOpen).toBe(false);
    expect(tooltip.logic.state.blockTooltipState).toBe("success");
    await tooltip.logic.cleanup();
  });

  it("keeps a started PDF image selection open during its creation gesture", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const tooltip = createTooltip();
    await tooltip.logic.initialize();

    await startPdfImageSelection(tooltip);
    expect(tooltip.logic.state).toMatchObject({
      isOpen: true,
      clickedSelectorId: null,
      pendingPdfImageSelectionId: "pdf-selection-1",
    });
    expect(tooltip.logic.state.selectionRange?.getBoundingClientRect()).toEqual(
      DOMRect.fromRect({ x: 10, y: 20, width: 100, height: 50 }),
    );
    expect(hasShortcutSelection(tooltip.events)).toBe(true);

    pointerDown(500, 500);
    mouseUp();
    expect(tooltip.logic.state.isOpen).toBe(true);

    vi.advanceTimersByTime(400);
    pointerDown(50, 30);
    mouseUp();
    expect(tooltip.logic.state.isOpen).toBe(true);

    pointerDown(500, 500);
    expect(tooltip.logic.state.isOpen).toBe(false);
    expect(tooltip.eventsOfType("pdfImageSelectionDismissed")).toEqual([
      { type: "pdfImageSelectionDismissed", selectionId: "pdf-selection-1" },
    ]);
    await tooltip.logic.cleanup();
  });

  it("keeps a PDF image selection open for a press in the tooltip and a touch drag from the image", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const container = document.createElement("div");
    const button = document.createElement("button");
    container.append(button);
    document.body.append(container);
    tooltip.logic.setTooltipContainerRef(container);
    await startPdfImageSelection(tooltip);
    vi.advanceTimersByTime(400);
    const touch = (type: string, x: number, y: number) =>
      document.body.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }),
      );

    pointerDown(500, 500, button);
    expect(tooltip.logic.state.isOpen).toBe(true);
    touch("touchstart", 50, 30);
    touch("touchend", 500, 500);
    expect(tooltip.logic.state.isOpen).toBe(true);

    touch("touchend", 500, 500);
    expect(tooltip.logic.state.isOpen).toBe(false);
    tooltip.logic.setTooltipContainerRef(null);
    await tooltip.logic.cleanup();
  });

  it("closes a PDF image selection on a tap outside after the creation gesture", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    await startPdfImageSelection(tooltip);
    vi.advanceTimersByTime(400);

    const touch = new Event("touchend", { bubbles: true });
    document.body.dispatchEvent(touch);

    expect(tooltip.logic.state.isOpen).toBe(false);
    expect(tooltip.logic.state.pendingPdfImageSelectionId).toBeNull();
    await tooltip.logic.cleanup();
  });

  it("moves, colours, creates and dismisses a PDF image selection", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    await startPdfImageSelection(tooltip);

    await tooltip.events.emit({
      type: "pdfImageSelectionMoved",
      selectionId: "other",
      rect: { x: 0, y: 0, width: 1, height: 1 },
    } as never);
    expect(
      tooltip.logic.state.selectionRange?.getBoundingClientRect().width,
    ).toBe(100);
    await tooltip.events.emit({
      type: "pdfImageSelectionMoved",
      selectionId: "pdf-selection-1",
      rect: { x: 0, y: 0, width: 30, height: 30 },
    } as never);
    expect(
      tooltip.logic.state.selectionRange?.getBoundingClientRect().width,
    ).toBe(30);

    await tooltip.logic.selectColor(2);
    expect(tooltip.logic.state.pendingPdfImageSelectionColor).toBe(2);
    expect(tooltip.eventsOfType("pdfImageSelectionColorChanged")).toEqual([
      {
        type: "pdfImageSelectionColorChanged",
        selectionId: "pdf-selection-1",
        color: 2,
        colorValue: "#A7FBB2",
      },
    ]);

    await tooltip.logic.createHighlight({ openEditor: true });
    expect(tooltip.eventsOfType("pdfImageSelectionCreateRequested")).toEqual([
      {
        type: "pdfImageSelectionCreateRequested",
        selectionId: "pdf-selection-1",
        color: 2,
        openEditor: true,
        addToActiveEditor: false,
      },
    ]);
    expect(tooltip.logic.state.isOpen).toBe(false);
    expect(tooltip.logic.state.pendingPdfImageSelectionId).toBeNull();

    await startPdfImageSelection(tooltip, "pdf-selection-2");
    await tooltip.logic.askAI({ source: "shortcut" });
    expect(tooltip.eventsOfType("pdfImageSelectionCreateRequested")[1]).toEqual(
      {
        type: "pdfImageSelectionCreateRequested",
        selectionId: "pdf-selection-2",
        color: 1,
        addToAi: true,
        aiEditorId: DEFAULT_AGENT_CHAT_EDITOR_ID,
      },
    );

    await startPdfImageSelection(tooltip, "pdf-selection-3");
    await tooltip.events.emit({
      type: "pdfImageSelectionDismissed",
      selectionId: "pdf-selection-3",
    } as never);
    expect(tooltip.logic.state.isOpen).toBe(false);
    expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("places the tooltip under a selection and the undo tooltip on the page", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    selectText("Selected words");
    mouseUp();

    const container = document.createElement("div");
    document.body.appendChild(container);
    tooltip.logic.setTooltipContainerRef(container);
    await vi.waitFor(() =>
      expect(tooltip.logic.state.tooltipFloatingStyles.position).toBe("fixed"),
    );
    expect(tooltip.logic.state.pdfTooltipStyles).toBeNull();

    const undoContainer = document.createElement("div");
    document.body.appendChild(undoContainer);
    tooltip.logic.setUndoTooltipContainerRef(undoContainer);
    await vi.waitFor(() =>
      expect(tooltip.logic.state.undoTooltipFloatingStyles.transform).toMatch(
        /^translate\(/,
      ),
    );

    tooltip.logic.setTooltipContainerRef(null);
    tooltip.logic.setUndoTooltipContainerRef(null);
    expect(tooltip.logic.state.tooltipFloatingStyles).toEqual({});
    expect(tooltip.logic.state.undoTooltipFloatingStyles).toEqual({});
    await tooltip.logic.cleanup();
  });

  it("places a PDF tooltip in its portal and follows window resizes until cleanup", async () => {
    const added: string[] = [];
    vi.spyOn(window, "addEventListener").mockImplementation(((name: string) => {
      added.push(name);
    }) as never);
    vi.spyOn(window, "removeEventListener").mockImplementation(((
      name: string,
    ) => {
      added.splice(added.indexOf(name), 1);
    }) as never);
    const portalRoot = document.createElement("div");
    document.body.appendChild(portalRoot);
    const tooltip = createTooltip({ portalRoot });
    tooltip.globalState.contentEntities[PAGE_ID].type = "pdf";
    await tooltip.logic.initialize();
    const pdfPage = document.createElement("div");
    document.body.appendChild(pdfPage);
    await tooltip.events.emit({
      type: "pdfImageSelectionStarted",
      selectionId: "pdf-selection-1",
      rect: { x: 10, y: 20, width: 100, height: 50 },
      contextElement: pdfPage,
    } as never);

    tooltip.logic.setTooltipContainerRef(document.createElement("div"));
    expect(tooltip.logic.state.pdfTooltipStyles).toEqual({
      position: "absolute",
      left: "10px",
      top: "80px",
    });
    expect(tooltip.logic.state.tooltipFloatingStyles).toEqual({});
    expect(added).toEqual(["resize"]);

    await tooltip.logic.cleanup();
    expect(added).toEqual([]);
  });
});
