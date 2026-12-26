// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  annotation,
  fire,
  mountResultCard,
  video,
} from "./test-result-card-shell";

const mountWithActions = async (
  inputs: Parameters<typeof mountResultCard>[0] = {},
) => {
  const actions = {
    toggleSelection: vi.fn(),
    selectRange: vi.fn(),
    showNotes: vi.fn(),
    saveUnsavedResult: vi.fn(async () => {}),
    saveAnnotationToLibrary: vi.fn(async () => {}),
    addSearchResultToAi: vi.fn(async () => {}),
  };
  const card = await mountResultCard({
    index: 2,
    selectionActionContentId: "selection",
    resultActions: actions as never,
    ...inputs,
  });
  return { ...card, actions };
};
const keyEvent = (type: string, init: KeyboardEventInit) =>
  new KeyboardEvent(type, init);

describe("selection of a card", () => {
  it("selects once for a press and its click", async () => {
    const { logic, find, actions } = await mountWithActions();
    const press = (init = {}) => {
      fire(
        find("select"),
        "pointerdown",
        logic.handleSelectShortcutPointerDown,
        { init },
      );
      fire(find("select"), "click", logic.handleSelectShortcutClick, { init });
    };
    press();
    expect(actions.toggleSelection).toHaveBeenCalledExactlyOnceWith(
      "selection",
      { index: 2 },
    );
    press({ shiftKey: true });
    expect(actions.selectRange).toHaveBeenCalledExactlyOnceWith(2);
    fire(find("select"), "click", logic.handleSelectShortcutClick);
    expect(actions.toggleSelection).toHaveBeenCalledTimes(2);
  });

  it("selects hovered cards while B is held, once for each card visit", async () => {
    const { logic, actions } = await mountWithActions();
    logic.handleResultCardMouseEnter();
    logic.handleHoverSelectKeyDown(
      keyEvent("keydown", { key: "b", metaKey: true }),
    );
    logic.handleResultCardMouseEnter();
    expect(actions.toggleSelection).not.toHaveBeenCalled();
    logic.handleHoverSelectKeyDown(keyEvent("keydown", { key: "b" }));
    logic.handleResultCardMouseEnter();
    logic.handleResultCardMouseEnter();
    expect(actions.toggleSelection).toHaveBeenCalledOnce();
    logic.setDidRunKeyboardHoverSelectAction(false);
    logic.handleResultCardMouseEnter();
    expect(actions.toggleSelection).toHaveBeenCalledTimes(2);
    logic.handleHoverSelectKeyUp(keyEvent("keyup", { key: "B" }));
    logic.handleResultCardMouseEnter();
    expect(actions.toggleSelection).toHaveBeenCalledTimes(2);
  });

  it("toggles an already selected card with B, unless its actions are off", async () => {
    const { logic, actions, inputs } = await mountWithActions({
      isSelected: true,
    });
    logic.handleHoverSelectKeyDown(keyEvent("keydown", { key: "b" }));
    expect(actions.toggleSelection).toHaveBeenCalledOnce();
    logic.resetKeyboardHoverSelectShortcut();
    logic.receiveInputs({ ...inputs, effectiveDisableActions: true });
    logic.handleHoverSelectKeyDown(keyEvent("keydown", { key: "b" }));
    expect(actions.toggleSelection).toHaveBeenCalledOnce();
  });
});

describe("notes, tags and saves of a card", () => {
  it("opens the notes once for a press and its click", async () => {
    const { logic, find, actions } = await mountWithActions();
    const onClick = (event: never) =>
      logic.handleNotesShortcutClick(event, "notes-key");
    fire(find("button"), "pointerdown", (event) =>
      logic.handleNotesShortcutPointerDown(event, "notes-key"),
    );
    fire(find("button"), "click", onClick);
    expect(actions.showNotes).toHaveBeenCalledExactlyOnceWith(
      "notes-key",
      undefined,
      undefined,
    );
    fire(find("button"), "click", onClick);
    expect(actions.showNotes).toHaveBeenCalledTimes(2);
  });

  it("handles the pointer and clicks on a tag", async () => {
    const { logic, find } = await mountResultCard();
    const onAddTagFilterAndOpenSidebar = vi.fn();
    const onRemoveTag = vi.fn();
    const clickTag = (disableActions: boolean) => {
      fire(find("tag"), "click", (event) =>
        logic.handleTagFilterClick("tag", event, {
          disableActions,
          onAddTagFilterAndOpenSidebar,
        }),
      );
      return fire(find("tag"), "click", (event) =>
        logic.handleTagRemoveClick("tag", event, {
          contentId: video.id,
          disableActions,
          onRemoveTag,
        }),
      );
    };
    expect(clickTag(true).isStopped).toBe(true);
    expect(onAddTagFilterAndOpenSidebar).not.toHaveBeenCalled();
    expect(onRemoveTag).not.toHaveBeenCalled();
    clickTag(false);
    expect(onAddTagFilterAndOpenSidebar).toHaveBeenCalledWith("tag");
    expect(onRemoveTag).toHaveBeenCalledWith(video.id, "tag");
    logic.handleTagMouseEnter("tag", true);
    expect(logic.state.hoveringTagId).toBeNull();
    logic.handleTagMouseEnter("tag");
    expect(logic.state.hoveringTagId).toBe("tag");
    logic.handleTagMouseLeave();
    expect(logic.state.hoveringTagId).toBeNull();
  });

  it("saves an unsaved result or the note of another user", async () => {
    const { logic, actions } = await mountWithActions({ entity: annotation });
    const params = {
      shouldUseUnsavedActionMenu: false,
      canSaveForeignAnnotation: true,
      isForeignAnnotationSaved: true,
      canonicalResultContentId: "canonical",
    };
    logic.runSaveAction(params);
    expect(actions.saveAnnotationToLibrary).not.toHaveBeenCalled();
    logic.runSaveAction({ ...params, isForeignAnnotationSaved: false });
    expect(actions.saveAnnotationToLibrary).toHaveBeenCalledWith("canonical");
    logic.runSaveAction({ ...params, shouldUseUnsavedActionMenu: true });
    expect(actions.saveUnsavedResult).toHaveBeenCalledExactlyOnceWith(
      annotation,
    );
    await vi.waitFor(() =>
      expect(logic.state.saveUnsavedResultState).toBe("success"),
    );
  });

  it("closes the sheet for an AI chat and gives a failure to the state and the caller", async () => {
    const { logic, actions } = await mountWithActions();
    logic.openMobileActionSheet();
    const addToChat = () =>
      logic.addToAiChat({
        entityId: video.id,
        addSearchResultToAi: actions.addSearchResultToAi as never,
      });
    await addToChat();
    expect(actions.addSearchResultToAi).toHaveBeenCalledExactlyOnceWith(
      video.id,
    );
    expect(logic.state).toMatchObject({
      isMobileActionSheetOpen: false,
      addToAiChatState: "success",
    });
    actions.addSearchResultToAi.mockRejectedValueOnce(new Error("offline"));
    await expect(addToChat()).rejects.toThrow("offline");
    expect(logic.state).toMatchObject({
      addToAiChatState: "error",
      addToAiChatError: "offline",
    });
  });

  it("returns a submitted save failure even after the card closes", async () => {
    const { logic } = await mountResultCard({ entity: annotation });
    const save = Promise.withResolvers<typeof annotation>();
    const submitted: string[] = [];
    const result = logic.saveUnsavedResult({
      entity: annotation,
      saveUnsavedResult: (entity) => {
        submitted.push(entity.id);
        return save.promise;
      },
    });
    await logic.cleanup();
    const error = new Error("offline");
    save.reject(error);
    await expect(result).rejects.toBe(error);
    expect(submitted).toEqual([annotation.id]);
  });

  it("saves the templates through the settings and refuses without them", async () => {
    const { logic } = await mountResultCard();
    const updateSettingConfig = vi.fn(async () => {});
    await logic.saveResultTemplate(
      { updateSettingConfig } as never,
      {} as never,
    );
    expect(updateSettingConfig).toHaveBeenCalledWith(
      "resultTemplates",
      expect.objectContaining({ templates: expect.any(Object) }),
    );
    await expect(
      logic.saveResultTemplate(undefined, {} as never),
    ).rejects.toThrow("Result template settings are unavailable");
  });
});

describe("opening a result elsewhere", () => {
  it("asks for the transcript route of a video", async () => {
    const { logic } = await mountResultCard();
    const emitEvent = vi.fn();
    const emitDetached = vi.fn();
    const open = (videoId: string | null, hasEmitter = true) =>
      logic.openYoutubeTranscript(undefined, {
        videoId,
        shareUrl: null,
        emitEvent: hasEmitter ? (emitEvent as never) : undefined,
        events: { emitDetached } as never,
      });
    open(null);
    expect(emitEvent).not.toHaveBeenCalled();
    open("a b");
    open("a b", false);
    for (const emit of [emitEvent, emitDetached]) {
      expect(emit).toHaveBeenCalledExactlyOnceWith({
        type: "dashboardRouteRequested",
        route: "transcript",
        transcriptContent: {
          type: "youtube-transcript",
          videoId: "a b",
          sourceUrl: "https://www.youtube.com/watch?v=a%20b",
          title: (video as { title: string }).title,
        },
      });
    }
  });

  it("opens in the native app, else in a browser tab", async () => {
    const card = await mountResultCard();
    const { logic, find } = card;
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const shareUrl = "https://example.com/share";
    const openPrimary = () => {
      logic.openMobileActionSheet();
      fire(find("button"), "click", (event) =>
        logic.openPrimaryFromMobileSheet(event, {
          primaryMobileMemexOpenUrl: shareUrl,
          webOpenUrl: "https://example.com/web",
          shareUrl,
          youtubeMobileOpenUrl: null,
          annotationMobileMemexSavedUrl: null,
          annotationMobileMemexSelectorId: "selector",
        }),
      );
      return logic.state.isMobileActionSheetOpen;
    };
    const openExternally = (url: string | null) =>
      fire(find("button"), "click", (event) =>
        logic.openExternallyFromMobileSheet(event, url),
      );
    expect(openPrimary()).toBe(false);
    expect(open.mock.calls[0][0]).toBe("https://example.com/web");
    logic.openMobileActionSheet();
    openExternally(null);
    expect(logic.state.isMobileActionSheetOpen).toBe(true);
    card.connectNativeApp();
    openPrimary();
    openExternally(shareUrl);
    expect(open).toHaveBeenCalledOnce();
    expect(card.nativeMessages).toMatchObject([
      { url: shareUrl, savedUrl: shareUrl, selectorId: "selector" },
      { url: shareUrl },
    ]);
  });
});
