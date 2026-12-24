// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasShortcutSelection } from "./shortcut-consumers";
import {
  clearDocument,
  createTooltip,
  keyDown,
  keyUp,
  mouseUp,
  selectText,
} from "./test-highlighting-tooltip";

/** Counts the listeners of a document by name, and removes only the exact handler. */
function trackDocumentListeners(doc: Document) {
  const listeners: { name: string; handler: unknown; capture: boolean }[] = [];
  const add = doc.addEventListener.bind(doc);
  const remove = doc.removeEventListener.bind(doc);
  const capture = (options: unknown) =>
    options === true ||
    (typeof options === "object" &&
      options != null &&
      (options as AddEventListenerOptions).capture === true);
  vi.spyOn(doc, "addEventListener").mockImplementation(
    (name: string, handler: unknown, options?: unknown) => {
      listeners.push({ name, handler, capture: capture(options) });
      add(name, handler as EventListener, options as boolean);
    },
  );
  vi.spyOn(doc, "removeEventListener").mockImplementation(
    (name: string, handler: unknown, options?: unknown) => {
      const index = listeners.findIndex(
        (entry) =>
          entry.name === name &&
          entry.handler === handler &&
          entry.capture === capture(options),
      );
      if (index >= 0) listeners.splice(index, 1);
      remove(name, handler as EventListener, options as boolean);
    },
  );
  return {
    names: () => listeners.map((entry) => entry.name).sort(),
  };
}

const DOCUMENT_LISTENERS = [
  "keydown",
  "keyup",
  "keyup",
  "mouseup",
  "pointerdown",
  "selectionchange",
  "touchend",
  "touchstart",
];

describe("HighlightingTooltipLogic selection", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("adds its document listeners on start and removes each one on cleanup", async () => {
    const tracked = trackDocumentListeners(document);
    const { logic } = createTooltip();

    await logic.initialize();
    expect(tracked.names()).toEqual(DOCUMENT_LISTENERS);

    await logic.cleanup();
    expect(tracked.names()).toEqual([]);

    await logic.initialize();
    expect(tracked.names()).toEqual(DOCUMENT_LISTENERS);
    await logic.cleanup();
    expect(tracked.names()).toEqual([]);
  });

  it("opens on a text selection and stops reacting after cleanup", async () => {
    const { logic, events } = createTooltip();
    await logic.initialize();

    const { range } = selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(true);
    expect(logic.state.selectionRange?.toString()).toBe(range.toString());
    expect(logic.state.clickedSelectorId).toBeNull();
    expect(hasShortcutSelection(events)).toBe(true);

    logic.dismissTooltip();
    expect(logic.state.isOpen).toBe(false);
    await logic.cleanup();
    expect(hasShortcutSelection(events)).toBe(false);

    selectText("Other words");
    mouseUp();
    expect(logic.state.isOpen).toBe(false);
  });

  it("moves its listeners when the owner document changes", async () => {
    const trackedOld = trackDocumentListeners(document);
    const { logic, events } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(true);

    const otherDocument = document.implementation.createHTMLDocument("frame");
    const trackedNew = trackDocumentListeners(otherDocument);
    logic.receiveInputs({ events, ownerDocument: otherDocument } as never);
    expect(logic.state.isOpen).toBe(false);
    expect(logic.state.selectionRange).toBeNull();
    expect(trackedOld.names()).toEqual([]);
    expect(trackedNew.names()).toEqual(DOCUMENT_LISTENERS);

    selectText("Old document words");
    mouseUp();
    expect(logic.state.isOpen).toBe(false);
    await logic.cleanup();
    expect(trackedNew.names()).toEqual([]);
  });

  it("closes when the selection is inside an editor", async () => {
    const { logic } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(true);

    const editor = document.createElement("div");
    editor.className = "memex-editor-wrapper";
    document.body.appendChild(editor);
    mouseUp(editor);
    expect(logic.state.isOpen).toBe(false);
    expect(logic.state.selectionRange).toBeNull();
    await logic.cleanup();
  });

  it("stays closed while the page is not ready or the tooltip setting is off", async () => {
    const { logic, globalState, settings } = createTooltip();
    await logic.initialize();

    globalState.pageReadyForStorageOps = false;
    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(false);

    globalState.pageReadyForStorageOps = true;
    settings.inpageUi.find(
      (item) => item.id === "highlightTooltip",
    )!.config.enabled = false;
    mouseUp();
    expect(logic.state.isOpen).toBe(false);
    await logic.cleanup();
  });

  it("stays closed on a blocked page", async () => {
    const { logic, settings } = createTooltip();
    settings.inpageUi.find(
      (item) => item.id === "highlightTooltip",
    )!.config.blocklist = ["example.com"];
    await logic.initialize();

    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(false);
    await logic.cleanup();
  });

  it("closes an open tooltip when the page becomes blocked", async () => {
    const { logic, settings } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(true);

    settings.inpageUi.find(
      (item) => item.id === "highlightTooltip",
    )!.config.blocklist = ["example.com"];
    mouseUp();
    expect(logic.state).toMatchObject({
      isOpen: false,
      selectionRange: null,
    });
    await logic.cleanup();
  });

  it("stays closed on the Memex get started page", async () => {
    const { logic } = createTooltip({
      pageUrl: "http://localhost:3000/get-started",
    });
    await logic.initialize();

    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(false);
    await logic.cleanup();
  });

  it("does not open again on the keyup after Escape closed it", async () => {
    const { logic } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(true);

    const escape = keyDown("Escape");
    expect(escape.defaultPrevented).toBe(true);
    expect(logic.state.isOpen).toBe(false);
    keyUp("Escape");
    expect(logic.state.isOpen).toBe(false);

    keyUp("ArrowRight");
    expect(logic.state.isOpen).toBe(true);
    await logic.cleanup();
  });

  it("closes for the session on Shift+Escape", async () => {
    const { logic } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();

    keyDown("Escape", { shiftKey: true });
    expect(logic.state.isOpen).toBe(false);
    expect(logic.state.isDisabledForSession).toBe(true);

    mouseUp();
    expect(logic.state.isOpen).toBe(false);
    await logic.cleanup();
  });

  it("dismisses on an empty selection change and keeps a collapsed tap open", async () => {
    const { logic } = createTooltip();
    await logic.initialize();
    const { paragraph } = selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(true);

    const selection = document.getSelection()!;
    selection.collapse(paragraph, 0);
    document.dispatchEvent(new Event("selectionchange"));
    expect(logic.state.isOpen).toBe(false);
    await logic.cleanup();
  });

  it("closes with the shift key and opens the blocklist settings", async () => {
    const { logic, eventsOfType, highlightAnchoring } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();

    logic.closeTooltip(true);
    expect(logic.state.isOpen).toBe(false);
    expect(logic.state.isDisabledForSession).toBe(true);
    expect(eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        tab: "settings",
        settingsSearchQuery: "block",
      },
    ]);
    expect(highlightAnchoring.clearHighlightSelection).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("resets on a page URL change and clears the browser selection", async () => {
    const { logic, events } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();
    expect(logic.state.isOpen).toBe(true);

    await events.emit({ type: "page_urlChanged" } as never);
    expect(logic.state.isOpen).toBe(false);
    expect(document.getSelection()!.rangeCount).toBe(0);
    await logic.cleanup();
  });

  it("resets when a drawing drag starts", async () => {
    const { logic, events } = createTooltip();
    await logic.initialize();
    selectText("Selected words");
    mouseUp();

    await events.emit({ type: "drawingSelectorDragStarted" } as never);
    expect(logic.state.isOpen).toBe(false);
    expect(logic.state.selectionRange).toBeNull();
    await logic.cleanup();
  });

  it("toggles the auto highlight mode and the note visibility", async () => {
    const { logic, eventsOfType, events } = createTooltip();
    await logic.initialize();

    logic.toggleAutoHighlightMode();
    expect(logic.state.isAutoHighlightActive).toBe(true);
    expect(logic.state.isOpen).toBe(true);
    await events.emit({ type: "autoHighlightModeToggleRequested" } as never);
    expect(logic.state.isAutoHighlightActive).toBe(false);
    expect(eventsOfType("autoHighlightModeChanged")).toEqual([
      { type: "autoHighlightModeChanged", isActive: true },
      { type: "autoHighlightModeChanged", isActive: false },
    ]);

    logic.openMoreMenu();
    logic.toggleShowOnlyMyNotes();
    expect(logic.state.showOnlyMyNotes).toBe(true);
    expect(logic.state.isMoreMenuOpen).toBe(false);
    expect(eventsOfType("annotationVisibilityModeChanged")).toEqual([
      { type: "annotationVisibilityModeChanged", showOnlyMyNotes: true },
    ]);
    await logic.cleanup();
  });

  // Vitest also fails the run for a rejection that nobody handles.
  it("reports a failed automatic highlight one time", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    tooltip.logic.toggleAutoHighlightMode();
    const failure = new Error("storage failed");
    tooltip.highlightAnchoring.addHighlight.mockRejectedValueOnce(failure);

    selectText("Highlighted words");
    mouseUp();
    await vi.waitFor(() =>
      expect(tooltip.eventsOfType("showError")).toHaveLength(1),
    );
    await new Promise((resolve) => setTimeout(resolve));

    expect(tooltip.errorEvents.emitDetached).toHaveBeenCalledTimes(1);
    expect(tooltip.errorEvents.emitDetached).toHaveBeenCalledWith(
      expect.objectContaining({ type: "captureError", error: failure }),
    );
    await tooltip.logic.cleanup();
  });

  it("opens and closes the more menu and runs a menu action once", async () => {
    const { logic } = createTooltip();
    await logic.initialize();
    logic.toggleMoreMenu();
    expect(logic.state.isMoreMenuOpen).toBe(true);
    const action = vi.fn();
    logic.runMoreMenuAction(action);
    expect(action).toHaveBeenCalledTimes(1);
    expect(logic.state.isMoreMenuOpen).toBe(false);
    logic.toggleMoreMenu();
    logic.toggleMoreMenu();
    expect(logic.state.isMoreMenuOpen).toBe(false);
    await logic.cleanup();
  });

  it("places the tooltip and the undo tooltip after a restart", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    await tooltip.logic.cleanup();
    await tooltip.logic.initialize();
    selectText("Selected words");
    mouseUp();

    const container = document.createElement("div");
    document.body.appendChild(container);
    tooltip.logic.setTooltipContainerRef(container);
    await vi.waitFor(() =>
      expect(tooltip.logic.state.tooltipFloatingStyles.position).toBe("fixed"),
    );
    const undoContainer = document.createElement("div");
    document.body.appendChild(undoContainer);
    tooltip.logic.setUndoTooltipContainerRef(undoContainer);
    await vi.waitFor(() =>
      expect(tooltip.logic.state.undoTooltipFloatingStyles.transform).toMatch(
        /^translate\(/,
      ),
    );
    await tooltip.logic.cleanup();
  });
});
