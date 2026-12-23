// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDocument,
  createTooltip,
  keyDown,
  mouseUp,
  noteContent,
  openWithSelection,
  PAGE_ID,
  primaryModifier,
  selectText,
  USER_ID,
} from "./test-highlighting-tooltip";

type Tooltip = ReturnType<typeof createTooltip>;

/** Opens the tooltip for an own highlight that has one note. */
async function clickHighlight(tooltip: Tooltip): Promise<void> {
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
  tooltip.globalState.contentEntities["note-9"] = {
    id: "note-9",
    type: "annotation",
    user_id: USER_ID,
    content: noteContent("selector-9"),
  };
  await tooltip.logic.handleHighlightClick({ contentId: "selector-9" });
}

function expectOneReport(
  tooltip: Tooltip,
  report: { error: Error; context: string; message: string },
): void {
  expect(tooltip.errorEvents.emitDetached.mock.calls).toEqual([
    [
      {
        type: "captureError",
        error: report.error,
        options: { context: report.context, errorClass: "red" },
      },
    ],
  ]);
  expect(tooltip.eventsOfType("showError")).toEqual([
    { type: "showError", errorCategory: "red", message: report.message },
  ]);
}

describe("HighlightingTooltipLogic writes that outlive the tooltip", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  it("reports a failed colour change one time, also after the tooltip closes", async () => {
    for (const closeDuringSave of [false, true]) {
      const tooltip = createTooltip();
      await clickHighlight(tooltip);
      const save = Promise.withResolvers<undefined>();
      tooltip.pageInteractions.updateSelector.mockReturnValue(save.promise);
      const error = new Error("offline");

      const changing = tooltip.logic.selectColor(3);
      if (closeDuringSave) await tooltip.logic.cleanup();
      save.reject(error);
      await changing;

      expectOneReport(tooltip, {
        error,
        context: "highlighting-tooltip:change-highlight-color",
        message: "Could not save the highlight color.",
      });
      expect(tooltip.logger.error).toHaveBeenCalledExactlyOnceWith(
        "Error selecting color",
        { error },
      );
      await tooltip.logic.cleanup();
    }
  });

  it("reports a default colour that was not saved", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    const error = new Error("offline");
    tooltip.settingsPlugin.updateHighlightColorsConfig.mockRejectedValue(error);

    await tooltip.logic.selectColor(2);

    expect(tooltip.globalLogic.saveNoteToPage).toHaveBeenCalledOnce();
    expectOneReport(tooltip, {
      error,
      context: "highlighting-tooltip:save-default-color",
      message: "Could not save the default highlight color.",
    });
    await tooltip.logic.cleanup();
  });

  it("deletes the note of a highlight after the tooltip closes", async () => {
    const tooltip = createTooltip();
    await clickHighlight(tooltip);
    const deletion = Promise.withResolvers<undefined>();
    tooltip.pageInteractions.deleteSelector.mockReturnValue(deletion.promise);

    void tooltip.logic.deleteHighlight();
    await vi.waitFor(() =>
      expect(tooltip.pageInteractions.deleteSelector).toHaveBeenCalledOnce(),
    );
    await tooltip.logic.cleanup();
    deletion.resolve(undefined);

    await vi.waitFor(() =>
      expect(tooltip.globalState.contentEntities["note-9"]).toBeUndefined(),
    );
    expect(
      tooltip.pageInteractions.deleteAnnotation,
    ).toHaveBeenCalledExactlyOnceWith({ annotationContentId: "note-9" });
    expect(tooltip.globalState.contentEntities["selector-9"]).toBeUndefined();
    expect(tooltip.errorEvents.emitDetached).not.toHaveBeenCalled();
  });

  it("deletes every undone highlight at close and reports a failure one time", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight();
    selectText("More words");
    mouseUp();
    await tooltip.logic.createHighlight();
    keyDown("z", primaryModifier());
    keyDown("z", primaryModifier());
    expect(tooltip.logic.state.pendingDeletes).toHaveLength(2);
    const error = new Error("offline");
    tooltip.pageInteractions.deleteAnnotation.mockRejectedValueOnce(error);

    await tooltip.logic.cleanup();

    await vi.waitFor(() =>
      expect(tooltip.pageInteractions.deleteAnnotation.mock.calls).toEqual([
        [{ annotationContentId: "note-2" }],
        [{ annotationContentId: "note-1" }],
      ]),
    );
    await vi.waitFor(() =>
      expect(tooltip.errorEvents.emitDetached).toHaveBeenCalled(),
    );
    expectOneReport(tooltip, {
      error: new AggregateError([error], "Could not delete highlights."),
      context: "highlighting-tooltip:delete-pending-highlights",
      message: "Could not delete highlights.",
    });
  });

  it.each([
    {
      name: "turning the tooltip on",
      save: (tooltip: Tooltip) => tooltip.logic.enableHighlightTooltip(),
    },
    {
      name: "blocking the page",
      save: (tooltip: Tooltip) =>
        tooltip.logic.blockHighlightTooltipOnCurrentPage(),
    },
    {
      name: "the highlight shortcut",
      save: (tooltip: Tooltip) =>
        tooltip.logic.handleShortcutTriggered({
          shortcutId: "createHighlight",
        }),
    },
  ])("reports a setting that $name did not save", async ({ save }) => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const error = new Error("offline");
    tooltip.settingsPlugin.updateSettingConfig.mockRejectedValue(error);

    await save(tooltip);

    expectOneReport(tooltip, {
      error,
      context: "highlighting-tooltip:save-setting",
      message: "Could not save the highlight tooltip setting.",
    });
    expect(tooltip.eventsOfType("showSaveNotification")).toEqual([]);
    await tooltip.logic.cleanup();
  });
});
