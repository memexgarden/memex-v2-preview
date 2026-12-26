// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_MEMEX_WIKIPEDIA_URL } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { DEFAULT_AGENT_CHAT_EDITOR_ID } from "@/features/core/ui/components/shared-composer/types";
import {
  clearDocument,
  createTooltip,
  mouseUp,
  noteContent,
  openWithSelection,
  PAGE_ID,
  selectText,
  USER_ID,
} from "./test-highlighting-tooltip";

type Tooltip = ReturnType<typeof createTooltip>;

function imageRange(): Range {
  const paragraph = document.createElement("p");
  paragraph.innerHTML = 'Image <img src="/picture.png" alt="Chart">';
  document.body.appendChild(paragraph);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  return range;
}

function expectOneHighlightReport(tooltip: Tooltip, error: Error): void {
  expect(tooltip.errorEvents.emitDetached.mock.calls).toEqual([
    [
      {
        type: "captureError",
        error,
        options: {
          context: "highlighting-tooltip:create-highlight",
          errorClass: "red",
        },
      },
    ],
  ]);
  expect(tooltip.eventsOfType("showError")).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Could not save the highlight.",
    },
  ]);
}

describe("HighlightingTooltipLogic highlight creation and Ask AI", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("creates a highlight with a note for the selection", async () => {
    const tooltip = createTooltip();
    const { range } = await openWithSelection(tooltip);

    await tooltip.logic.createHighlight();

    const [addedRange, shouldRender, color, content] =
      tooltip.highlightAnchoring.addHighlight.mock.calls[0];
    expect(addedRange.toString()).toBe(range.toString());
    expect(shouldRender).toBe(true);
    expect(color).toBe(1);
    expect(content).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Selected words" }],
        },
      ],
    });
    expect(tooltip.globalState.contentEntities["selector-1"]).toMatchObject({
      id: "selector-1",
      target_id: PAGE_ID,
    });
    expect(document.getSelection()!.rangeCount).toBe(0);
    expect(tooltip.logic.state.isOpen).toBe(false);
    expect(tooltip.globalLogic.generateContentId).toHaveBeenCalledWith(
      "annotation",
    );
    expect(tooltip.globalLogic.saveNoteToPage).toHaveBeenCalledWith(
      noteContent("selector-1"),
      PAGE_ID,
      "note-1",
      false,
    );
    expect(tooltip.eventsOfType("onboarding_completeSubsteps")).toEqual([]);
    await tooltip.logic.cleanup();
  });

  it("routes a new highlight to a new note or to the last active editor", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight({ openEditor: true });
    selectText("More words");
    mouseUp();
    await tooltip.logic.createHighlight({ addToActiveEditor: true });

    expect(tooltip.eventsOfType("selectorReferenceAddRequested")).toEqual([
      {
        type: "selectorReferenceAddRequested",
        selectorId: "selector-1",
        routing: "new-note",
      },
      {
        type: "selectorReferenceAddRequested",
        selectorId: "selector-2",
        routing: "last-active-editor",
      },
    ]);
    expect(tooltip.globalLogic.saveNoteToPage).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("completes the onboarding step for a highlight on the onboarding page", async () => {
    const tooltip = createTooltip({ pageUrl: ONBOARDING_MEMEX_WIKIPEDIA_URL });
    await openWithSelection(tooltip);
    await tooltip.logic.createHighlight();

    expect(tooltip.eventsOfType("onboarding_completeSubsteps")).toEqual([
      {
        type: "onboarding_completeSubsteps",
        substepIds: ["annotation-web-highlight"],
      },
    ]);
    await tooltip.logic.cleanup();
  });

  it("creates nothing while the page is not ready or the action is not allowed", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    tooltip.globalState.pageReadyForStorageOps = false;
    await tooltip.logic.createHighlight();
    tooltip.globalState.pageReadyForStorageOps = true;
    tooltip.globalState.contentEntities[PAGE_ID].unsaved = true;
    tooltip.globalLogic.isActionAllowed.mockReturnValue(false);
    await tooltip.logic.createHighlight();

    expect(tooltip.globalLogic.isActionAllowed).toHaveBeenCalledWith({
      showPricingModal: true,
    });
    expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("saves the images of a formatted highlight and reports a failed upload", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const paragraph = document.createElement("p");
    paragraph.innerHTML = 'Image <img src="/picture.png" alt="Chart">';
    document.body.appendChild(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    tooltip.imageSupport.uploadImage.mockResolvedValue({ success: false });

    await tooltip.logic.createHighlight({ range });

    const imageUrl = new URL("/picture.png", document.baseURI).href;
    expect(tooltip.contentExtraction.fetchImage).toHaveBeenCalledWith(imageUrl);
    expect(tooltip.globalLogic.addTempImageContentToCache).toHaveBeenCalledWith(
      { imageId: "image-1", dataUrl: "data:image/png;base64,aW1hZ2U=" },
    );
    expect(tooltip.imageSupport.uploadImage).toHaveBeenCalledWith({
      id: "image-1",
      bytes: "aW1hZ2U=",
      mimeType: "image/png",
      description: "Chart",
      fileName: "highlight-image.png",
      isReference: true,
      originalUrl: imageUrl,
      expectedUserId: USER_ID,
    });
    await vi.waitFor(() =>
      expect(tooltip.errorEvents.emitDetached).toHaveBeenCalledWith({
        type: "captureError",
        error: new Error("Could not upload an image in the highlight."),
        options: {
          context: "highlighting-tooltip:upload-formatted-image",
          errorClass: "red",
        },
      }),
    );
    expect(tooltip.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Could not save an image in the highlight.",
      },
    ]);
    await tooltip.logic.cleanup();
  });

  it("reports an image that the cache cannot take, and still saves the note", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const error = new Error("cache is closed");
    tooltip.globalLogic.addTempImageContentToCache.mockImplementation(() => {
      throw error;
    });

    await tooltip.logic.createHighlight({ range: imageRange() });

    expect(tooltip.errorEvents.emitDetached.mock.calls).toEqual([
      [
        {
          type: "captureError",
          error,
          options: {
            context: "highlighting-tooltip:upload-formatted-image",
            errorClass: "red",
          },
        },
      ],
    ]);
    expect(tooltip.imageSupport.uploadImage).not.toHaveBeenCalled();
    expect(tooltip.globalLogic.saveNoteToPage).toHaveBeenCalledOnce();
    await tooltip.logic.cleanup();
  });

  it.each([
    { name: "a rejected selector save", renderImmediately: false },
    { name: "a rejected immediate selector save", renderImmediately: true },
  ])(
    "reports $name one time, also after the tooltip closes",
    async ({ renderImmediately }) => {
      const tooltip = createTooltip();
      const { range } = await openWithSelection(tooltip);
      const error = new Error("offline");
      const save = Promise.withResolvers<never>();
      tooltip.highlightAnchoring.addHighlight.mockReturnValue(save.promise);

      const saving = tooltip.logic
        .createHighlight({ range, renderImmediately })
        .catch((reason: unknown) => reason);
      await vi.waitFor(() =>
        expect(tooltip.highlightAnchoring.addHighlight).toHaveBeenCalledOnce(),
      );
      await tooltip.logic.cleanup();
      save.reject(error);

      expect(await saving).toBe(error);
      expectOneHighlightReport(tooltip, error);
      expect(tooltip.globalLogic.saveNoteToPage).not.toHaveBeenCalled();
    },
  );

  it("reports an error that the immediate highlight rendering throws", async () => {
    const tooltip = createTooltip();
    const { range } = await openWithSelection(tooltip);
    const error = new Error("range is detached");
    tooltip.annotations.renderHighlightRange.mockImplementation(() => {
      throw error;
    });

    await expect(
      tooltip.logic.createHighlight({ range, renderImmediately: true }),
    ).rejects.toBe(error);

    expectOneHighlightReport(tooltip, error);
    await tooltip.logic.cleanup();
  });

  it("leaves the report of a failed note save to the note owner", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    const error = new Error("offline");
    tooltip.globalLogic.saveNoteToPage.mockRejectedValue(error);

    await expect(tooltip.logic.createHighlight()).rejects.toBe(error);

    expect(tooltip.errorEvents.emitDetached).not.toHaveBeenCalled();
    expect(tooltip.eventsOfType("showError")).toEqual([]);
    await tooltip.logic.cleanup();
  });

  it("asks AI about a selection with an unsaved selector", async () => {
    const tooltip = createTooltip({ pageUrl: ONBOARDING_MEMEX_WIKIPEDIA_URL });
    await openWithSelection(tooltip);

    await tooltip.logic.askAI({ source: "highlight-tooltip" });

    expect(tooltip.highlightAnchoring.addHighlight.mock.calls[0][1]).toBe(
      false,
    );
    expect(tooltip.globalState.contentEntities["selector-1"]).toMatchObject({
      unsaved: true,
    });
    expect(tooltip.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        tab: "summarize",
        initEditor: {
          editorId: DEFAULT_AGENT_CHAT_EDITOR_ID,
          "memex-reference": { contentId: "selector-1" },
        },
      },
    ]);
    expect(tooltip.eventsOfType("onboarding_completeSubsteps")).toEqual([
      {
        type: "onboarding_completeSubsteps",
        substepIds: ["ask-ai-about-sections-web"],
      },
    ]);
    expect(document.getSelection()!.rangeCount).toBe(0);
    expect(tooltip.logic.state.isOpen).toBe(false);
    expect(tooltip.globalLogic.saveNoteToPage).not.toHaveBeenCalled();
    await tooltip.logic.cleanup();
  });

  it("asks AI about a clicked highlight in the active AI chat", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    const { range } = selectText("Highlighted words");
    document.getSelection()!.removeAllRanges();
    tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);
    tooltip.globalState.contentEntities["selector-9"] = {
      id: "selector-9",
      type: "selector",
      target_id: PAGE_ID,
    };
    tooltip.globalState.activeEditorId = "agent-chat-thread-1";
    tooltip.globalLogic.getEditor.mockReturnValue({});
    await tooltip.logic.handleHighlightClick({ contentId: "selector-9" });

    await tooltip.events.emit({ type: "contextMenuAskAI" } as never);
    expect(tooltip.eventsOfType("sidebarOpen")).toEqual([]);
    await tooltip.logic.askAI({ source: "context-menu" });

    expect(tooltip.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        tab: "summarize",
        initEditor: {
          editorId: "agent-chat-thread-1",
          "memex-reference": { contentId: "selector-9" },
        },
      },
    ]);
    expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();
    expect(tooltip.eventsOfType("onboarding_completeSubsteps")).toEqual([]);
    await tooltip.logic.cleanup();
  });

  it.each([
    { props: { addToActiveEditor: true }, routing: "last-active-editor" },
    { props: { openEditor: true }, routing: "new-note" },
  ])(
    "adds a clicked highlight to the $routing editor without a new selector",
    async ({ props, routing }) => {
      const tooltip = createTooltip();
      await tooltip.logic.initialize();
      const { range } = selectText("Highlighted words");
      document.getSelection()!.removeAllRanges();
      tooltip.highlightAnchoring.selectHighlight.mockReturnValue(range);
      tooltip.globalState.contentEntities["selector-9"] = {
        id: "selector-9",
        type: "selector",
        target_id: PAGE_ID,
      };
      await tooltip.logic.handleHighlightClick({ contentId: "selector-9" });

      await tooltip.logic.createHighlight(props);

      expect(tooltip.eventsOfType("selectorReferenceAddRequested")).toEqual([
        {
          type: "selectorReferenceAddRequested",
          selectorId: "selector-9",
          routing,
        },
      ]);
      expect(tooltip.logic.state.isOpen).toBe(false);
      expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();
      await tooltip.logic.cleanup();
    },
  );

  it("creates highlights from the context menu only with a selection", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    await tooltip.events.emit({ type: "contextMenuAddHighlight" } as never);
    expect(tooltip.highlightAnchoring.addHighlight).not.toHaveBeenCalled();

    selectText("Selected words");
    await tooltip.logic.handleContextMenuAddNote();
    expect(tooltip.eventsOfType("selectorReferenceAddRequested")).toEqual([
      {
        type: "selectorReferenceAddRequested",
        selectorId: "selector-1",
        routing: "new-note",
      },
    ]);
    await tooltip.logic.cleanup();
  });

  it("creates and shows each auto highlight when a selection ends", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    tooltip.logic.toggleAutoHighlightMode();

    const { range } = selectText("Auto words");
    mouseUp();
    await vi.waitFor(() =>
      expect(tooltip.globalLogic.saveNoteToPage).toHaveBeenCalled(),
    );

    expect(tooltip.highlightAnchoring.addHighlight.mock.calls[0][1]).toBe(
      false,
    );
    expect(tooltip.annotations.renderHighlightRange).toHaveBeenCalledWith(
      "selector-1",
      "#FDFF95",
      expect.anything(),
      expect.anything(),
    );
    expect(
      tooltip.highlightAnchoring.setRenderedHighlights,
    ).toHaveBeenCalledWith(new Map([["selector-1", ["rendered"]]]));
    expect(tooltip.logic.state.isOpen).toBe(true);
    expect(tooltip.logic.state.selectionRange?.toString()).toBe(
      range.toString(),
    );

    const onPostClick =
      tooltip.annotations.renderHighlightRange.mock.calls[0][3].onPostClick;
    onPostClick();
    expect(tooltip.eventsOfType("highlightClicked")).toEqual([
      { type: "highlightClicked", contentId: "selector-1" },
    ]);
    await tooltip.logic.cleanup();
  });

  it("does not open an auto highlight again after a disconnect during its save", async () => {
    const tooltip = createTooltip();
    await tooltip.logic.initialize();
    tooltip.logic.toggleAutoHighlightMode();
    let finishSave = () => {};
    tooltip.globalLogic.saveNoteToPage.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishSave = () => resolve(undefined);
        }),
    );

    selectText("Auto words");
    mouseUp();
    await vi.waitFor(() =>
      expect(tooltip.globalLogic.saveNoteToPage).toHaveBeenCalled(),
    );
    tooltip.logic.dismissTooltip();
    tooltip.logic.disconnect();
    finishSave();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(tooltip.logic.state.isOpen).toBe(false);
    await tooltip.logic.cleanup();
  });

  it.each([
    ["a highlight", (tooltip: Tooltip) => tooltip.logic.createHighlight()],
    [
      "a highlight for the active editor",
      (tooltip: Tooltip) =>
        tooltip.logic.createHighlight({ addToActiveEditor: true }),
    ],
    [
      "an Ask AI highlight",
      (tooltip: Tooltip) => tooltip.logic.askAI({ source: "context-menu" }),
    ],
  ])("keeps a newer selection and its toolbar when %s ends", async (_, run) => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    const addHighlight = tooltip.highlightAnchoring.addHighlight;
    const added = Promise.withResolvers<void>();
    const create = addHighlight.getMockImplementation()!;
    addHighlight.mockImplementationOnce(async (...args) => {
      await added.promise;
      return create(...args);
    });

    const running = run(tooltip);
    await vi.waitFor(() => expect(addHighlight).toHaveBeenCalled());
    // The same words at another place are a newer selection too.
    const newer = selectText("Selected words").range;
    mouseUp();
    added.resolve();
    await running;

    expect(tooltip.globalState.contentEntities["selector-1"]).toBeDefined();
    const selected = document.getSelection()!.getRangeAt(0);
    expect(selected.startContainer).toBe(newer.startContainer);
    expect(tooltip.logic.state.isOpen).toBe(true);
    expect(tooltip.logic.state.selectionRange!.startContainer).toBe(
      newer.startContainer,
    );
    await tooltip.logic.cleanup();
  });

  it("does not open the AI chat when cleanup comes during the Ask AI highlight", async () => {
    const tooltip = createTooltip();
    await openWithSelection(tooltip);
    const addHighlight = tooltip.highlightAnchoring.addHighlight;
    let finishHighlight = () => {};
    addHighlight.mockImplementationOnce(
      (range, shouldRender) =>
        new Promise((resolve) => {
          finishHighlight = () =>
            resolve(addHighlight.getMockImplementation()!(range, shouldRender));
        }) as ReturnType<typeof addHighlight>,
    );

    const asking = tooltip.logic.askAI({ source: "highlight-tooltip" });
    await vi.waitFor(() => expect(addHighlight).toHaveBeenCalled());
    await tooltip.logic.cleanup();
    finishHighlight();
    await asking;

    expect(tooltip.eventsOfType("sidebarOpen")).toEqual([]);
    expect(
      tooltip.globalLogic.addContentEntitiesToCache,
    ).not.toHaveBeenCalled();
  });
});
