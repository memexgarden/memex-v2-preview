// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDocument,
  createTooltip,
  FAKE_TIMERS,
  flush,
  keyDown,
  noteContent,
  openWithSelection,
  PAGE_ID,
  primaryModifier,
  selectText,
  USER_ID,
} from "./test-highlighting-tooltip";

describe("HighlightingTooltipLogic undo, delete and colour", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("removes the last highlight on undo and deletes its note after ten seconds", async () => {
    vi.useFakeTimers({ toFake: FAKE_TIMERS });
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight();
    tooltip.globalState.contentEntities["note-1"] = {
      id: "note-1",
      type: "annotation",
    };

    keyDown("z", primaryModifier());
    expect(tooltip.highlightAnchoring.removeHighlight).toHaveBeenCalledWith(
      "selector-1",
    );
    expect(tooltip.logic.state.isUndoTooltipVisible).toBe(true);
    expect(tooltip.logic.state.undoCountdown).toBe(10);
    expect(tooltip.logic.state.pendingDeletes).toMatchObject([
      { noteId: "note-1", selectorId: "selector-1" },
    ]);

    vi.advanceTimersByTime(1000);
    expect(tooltip.logic.state.undoCountdown).toBe(9);
    expect(tooltip.pageInteractions.deleteAnnotation).not.toHaveBeenCalled();
    vi.advanceTimersByTime(9000);
    await flush();

    expect(tooltip.pageInteractions.deleteAnnotation).toHaveBeenCalledTimes(1);
    expect(tooltip.pageInteractions.deleteAnnotation).toHaveBeenCalledWith({
      annotationContentId: "note-1",
    });
    expect(tooltip.globalState.contentEntities["note-1"]).toBeUndefined();
    expect(tooltip.logic.state.isUndoTooltipVisible).toBe(false);
    expect(tooltip.logic.state.pendingDeletes).toEqual([]);
    expect(tooltip.logic.state.deletePendingHighlightsState).toBe("success");
    vi.advanceTimersByTime(20000);
    expect(tooltip.pageInteractions.deleteAnnotation).toHaveBeenCalledTimes(1);
    await tooltip.logic.cleanup();
  });

  it("restores an undone highlight on redo and deletes nothing", async () => {
    vi.useFakeTimers({ toFake: FAKE_TIMERS });
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight();

    keyDown("z", primaryModifier());
    expect(
      keyDown("z", { ...primaryModifier(), shiftKey: true }).defaultPrevented,
    ).toBe(true);
    expect(
      keyDown("z", { ...primaryModifier(), shiftKey: true }).defaultPrevented,
    ).toBe(false);

    expect(tooltip.highlightAnchoring.renderHighlights).toHaveBeenCalledWith([
      tooltip.globalState.contentEntities["selector-1"],
    ]);
    expect(tooltip.logic.state.isUndoTooltipVisible).toBe(false);
    expect(tooltip.logic.state.pendingDeletes).toEqual([]);
    vi.advanceTimersByTime(20000);
    await flush();
    expect(tooltip.pageInteractions.deleteAnnotation).not.toHaveBeenCalled();

    keyDown("z", primaryModifier());
    expect(tooltip.highlightAnchoring.removeHighlight).toHaveBeenCalledTimes(2);
    await tooltip.logic.cleanup();
  });

  it("deletes at once on request and restores a highlight whose delete fails", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight();
    keyDown("z", primaryModifier());
    const failure = new Error("offline");
    tooltip.pageInteractions.deleteAnnotation.mockRejectedValueOnce(failure);

    tooltip.logic.executeImmediateDelete();
    await vi.waitFor(() =>
      expect(tooltip.logic.state.deletePendingHighlightsState).toBe("error"),
    );

    expect(tooltip.highlightAnchoring.renderHighlights).toHaveBeenCalledTimes(
      1,
    );
    expect(tooltip.errorEvents.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: new AggregateError([failure], "Could not delete highlights."),
      options: {
        context: "highlighting-tooltip:delete-pending-highlights",
        errorClass: "red",
      },
    });
    expect(tooltip.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Could not delete highlights.",
      },
    ]);

    keyDown("z", primaryModifier());
    expect(tooltip.logic.state.pendingDeletes).toMatchObject([
      { noteId: "note-1" },
    ]);
    await tooltip.logic.cleanup();
  });

  it("deletes the notes of pending undos when it is cleaned up", async () => {
    vi.useFakeTimers({ toFake: FAKE_TIMERS });
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight();
    keyDown("z", primaryModifier());

    await tooltip.logic.cleanup();
    await flush();

    expect(tooltip.pageInteractions.deleteAnnotation).toHaveBeenCalledWith({
      annotationContentId: "note-1",
    });
    vi.advanceTimersByTime(20000);
    await flush();
    expect(tooltip.pageInteractions.deleteAnnotation).toHaveBeenCalledTimes(1);
  });

  it("selects a clicked highlight and deletes it with its only note", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.globalState.contentEntities["selector-9"] = {
      id: "selector-9",
      type: "selector",
      selector_type: "text",
      target_id: PAGE_ID,
      user_id: USER_ID,
    };
    tooltip.globalState.contentEntities["note-9"] = {
      id: "note-9",
      type: "annotation",
      user_id: USER_ID,
      content: noteContent("selector-9"),
    };
    tooltip.globalState.contentEntities["note-10"] = {
      id: "note-10",
      type: "annotation",
      content: noteContent("other"),
    };
    tooltip.globalState.referencesByContentEntityId = {
      "note-10": {
        contentEntityIds: [{ id: "selector-9" }, { id: "other" }],
        tagIds: ["tag-1"],
      },
    };
    tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);

    await tooltip.events.emit({
      type: "highlightClicked",
      contentId: "selector-9",
    } as never);
    await vi.waitFor(() => expect(tooltip.logic.state.isOpen).toBe(true));

    expect(tooltip.eventsOfType("dashboardSelectorNoteViewRequested")).toEqual([
      { type: "dashboardSelectorNoteViewRequested", selectorId: "selector-9" },
    ]);
    expect(tooltip.logic.state.clickedSelectorId).toBe("selector-9");
    expect(tooltip.logic.state.canDeleteClickedSelector).toBe(true);

    const backspace = keyDown("Backspace");
    expect(backspace.defaultPrevented).toBe(true);
    await vi.waitFor(() =>
      expect(tooltip.logic.state.deleteHighlightState).toBe("success"),
    );

    expect(tooltip.pageInteractions.deleteSelector).toHaveBeenCalledWith({
      selectorContentId: "selector-9",
    });
    expect(tooltip.pageInteractions.deleteAnnotation).toHaveBeenCalledWith({
      annotationContentId: "note-9",
    });
    expect(tooltip.highlightAnchoring.removeHighlight).toHaveBeenCalledWith(
      "selector-9",
    );
    expect(tooltip.globalState.contentEntities["selector-9"]).toBeUndefined();
    expect(tooltip.globalState.contentEntities["note-9"]).toBeUndefined();
    expect(tooltip.globalState.contentEntities["note-10"]).toBeDefined();
    expect(tooltip.globalState.referencesByContentEntityId).toEqual({
      "note-10": { contentEntityIds: [{ id: "other" }], tagIds: ["tag-1"] },
    });
    expect(tooltip.logic.state).toMatchObject({
      isOpen: false,
      selectionRange: null,
      clickedSelectorId: null,
      canDeleteClickedSelector: false,
    });
    await tooltip.logic.cleanup();
  });

  it("ignores a highlight click that a newer click replaced", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.highlightAnchoring.selectHighlight.mockReturnValueOnce(range);
    vi.spyOn(window, "requestAnimationFrame").mockImplementationOnce(
      (callback) => {
        void tooltip.logic.handleHighlightClick({ contentId: "selector-gone" });
        callback(0);
        return 1;
      },
    );

    await tooltip.logic.handleHighlightClick({ contentId: "selector-9" });

    expect(tooltip.logic.state).toMatchObject({
      isOpen: false,
      clickedSelectorId: null,
    });
    await tooltip.logic.cleanup();
  });

  it("ends a highlight click that waits for a frame when the tooltip closes", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);
    // A hidden page gives no frame.
    const request = vi
      .spyOn(window, "requestAnimationFrame")
      .mockReturnValue(7);
    const cancel = vi.spyOn(window, "cancelAnimationFrame");

    const click = tooltip.logic.handleHighlightClick({
      contentId: "selector-9",
    });
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    await tooltip.logic.cleanup();
    await click;

    expect(cancel).toHaveBeenCalledWith(7);
    expect(tooltip.logic.state.isOpen).toBe(false);
  });

  it("does not delete a highlight of another user and reports a failed delete", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);
    tooltip.globalState.contentEntities["selector-other"] = {
      id: "selector-other",
      type: "selector",
      target_id: PAGE_ID,
      user_id: "user-2",
    };
    tooltip.globalState.contentEntities["selector-own"] = {
      id: "selector-own",
      type: "selector",
      target_id: PAGE_ID,
      user_id: USER_ID,
    };

    await tooltip.logic.handleHighlightClick({ contentId: "selector-other" });
    expect(tooltip.logic.state.clickedSelectorId).toBe("selector-other");
    expect(tooltip.logic.state.canDeleteClickedSelector).toBe(false);
    expect(keyDown("Backspace").defaultPrevented).toBe(false);
    await tooltip.logic.deleteHighlight();
    expect(tooltip.pageInteractions.deleteSelector).not.toHaveBeenCalled();

    await tooltip.logic.handleHighlightClick({ contentId: "selector-own" });
    const failure = new Error("denied");
    tooltip.pageInteractions.deleteSelector.mockRejectedValueOnce(failure);
    await tooltip.logic.deleteHighlight();

    expect(tooltip.logic.state.deleteHighlightState).toBe("error");
    expect(tooltip.errorEvents.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: {
        context: "highlighting-tooltip:delete-highlight",
        errorClass: "red",
      },
    });
    expect(tooltip.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Error deleting highlight: denied",
      },
    ]);
    expect(tooltip.globalState.contentEntities["selector-own"]).toBeDefined();
    await tooltip.logic.cleanup();
  });

  it("changes the colour of a clicked highlight", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);
    tooltip.highlightAnchoring.findAnnotationBySelectorId.mockReturnValue({
      id: "note-9",
    });
    tooltip.globalState.contentEntities["selector-9"] = {
      id: "selector-9",
      type: "selector",
      selector_type: "text",
      target_id: PAGE_ID,
      user_id: USER_ID,
      color: 1,
    };
    await tooltip.logic.handleHighlightClick({ contentId: "selector-9" });
    tooltip.logic.toggleColorPicker();
    expect(tooltip.logic.state.isColorPickerOpen).toBe(true);
    let finishUpdate = () => {};
    tooltip.pageInteractions.updateSelector.mockImplementationOnce(
      () =>
        new Promise<undefined>(
          (resolve) => (finishUpdate = () => resolve(undefined)),
        ),
    );

    const colourChange = tooltip.logic.selectColor(3);
    expect(tooltip.logic.state.isColorPickerOpen).toBe(false);
    tooltip.logic.toggleColorPicker();
    finishUpdate();
    await colourChange;

    const updatedSelector = {
      ...tooltip.globalState.contentEntities["selector-9"],
    };
    expect(updatedSelector.color).toBe(3);
    expect(
      tooltip.highlightAnchoring.refreshHighlightColors,
    ).toHaveBeenCalled();
    expect(tooltip.pageInteractions.updateSelector).toHaveBeenCalledWith({
      selector: updatedSelector,
    });
    expect(tooltip.logic.state.isColorPickerOpen).toBe(false);
    expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("creates a highlight in the chosen colour and keeps it as the default", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);

    keyDown("2");
    await vi.waitFor(() =>
      expect(
        tooltip.settingsPlugin.updateHighlightColorsConfig,
      ).toHaveBeenCalledWith({ defaultColor: 2 }),
    );
    expect(tooltip.highlightAnchoring.addHighlight.mock.calls[0][2]).toBe(2);
    await tooltip.logic.cleanup();
  });

  it("logs a failed colour change", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    const failure = new Error("no anchor");
    tooltip.highlightAnchoring.addHighlight.mockRejectedValueOnce(failure);

    await tooltip.logic.selectColor(2);

    expect(tooltip.logger.error).toHaveBeenCalledWith("Error selecting color", {
      error: failure,
    });
    expect(
      tooltip.settingsPlugin.updateHighlightColorsConfig,
    ).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("does not restore a highlight whose delete fails after cleanup", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight();
    keyDown("z", primaryModifier());
    let failDelete = () => {};
    tooltip.pageInteractions.deleteAnnotation.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failDelete = () => reject(new Error("offline"));
        }),
    );

    tooltip.logic.executeImmediateDelete();
    await vi.waitFor(() =>
      expect(tooltip.pageInteractions.deleteAnnotation).toHaveBeenCalled(),
    );
    const cleanup = tooltip.logic.cleanup();
    failDelete();
    await cleanup;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(tooltip.highlightAnchoring.renderHighlights).not.toHaveBeenCalled();
  });

  it("selects a clicked highlight after a restart", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    await tooltip.logic.cleanup();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.globalState.contentEntities["selector-9"] = {
      id: "selector-9",
      type: "selector",
      selector_type: "text",
      target_id: PAGE_ID,
      user_id: USER_ID,
    };
    tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);

    await tooltip.events.emit({
      type: "highlightClicked",
      contentId: "selector-9",
    } as never);

    await vi.waitFor(() => expect(tooltip.logic.state.isOpen).toBe(true));
    expect(tooltip.logic.state.clickedSelectorId).toBe("selector-9");
    await tooltip.logic.cleanup();
  });
});
