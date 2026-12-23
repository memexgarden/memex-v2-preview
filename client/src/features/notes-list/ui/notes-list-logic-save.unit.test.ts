// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildAnnotationEntity,
  buildPageEntity,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { buildSharedNotesReferenceKey } from "@/features/sharing/types";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import {
  buildEditor,
  buildSharedSource,
  CONTENT_ID,
  referencesWithSources,
  setupNotesListLogicTest,
} from "./test-notes-list-logic";

const savedPage = {
  ...buildPageEntity(CONTENT_ID),
  unsaved: false,
} as ContentEntity;
const content = { type: "doc", content: [] };

/** A notes list on a saved page with an active editor of the new note. */
async function setupSave(options?: {
  page?: ContentEntity;
  editor?: Parameters<typeof buildEditor>[0];
  sourceContext?: { sharedResourceId?: string };
  sources?: ReturnType<typeof buildSharedSource>[];
}) {
  const test = await setupNotesListLogicTest({
    globalState: {
      contentEntities: { [CONTENT_ID]: options?.page ?? savedPage },
    },
    inputs: { sourceContext: options?.sourceContext },
    loadNotesForContentId: async () =>
      referencesWithSources(options?.sources ?? []),
  });
  const active = buildEditor({
    id: DEFAULT_NOTES_EDITOR_ID,
    content,
    ...options?.editor,
  });
  const newNoteEditor =
    active.editor.getEditorId() === DEFAULT_NOTES_EDITOR_ID
      ? active
      : buildEditor({ id: DEFAULT_NOTES_EDITOR_ID });
  test.globalLogic.getActiveEditor.mockReturnValue(active.editor);
  test.editors[DEFAULT_NOTES_EDITOR_ID] = newNoteEditor.editor;
  return { ...test, active, newNoteEditor };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("NotesListLogic note save", () => {
  it("fails without a cached content entity", async () => {
    const { logic } = await setupNotesListLogicTest();

    await expect(logic.saveNote({})).rejects.toThrow("No content data found");
  });

  it("saves nothing on an unsaved page when the plan does not allow it", async () => {
    const { logic, globalLogic } = await setupSave({
      page: buildPageEntity(CONTENT_ID),
    });
    globalLogic.isActionAllowed.mockReturnValue(false);

    await expect(logic.saveNote({})).resolves.toBeUndefined();

    expect(globalLogic.isActionAllowed).toHaveBeenCalledWith({
      showPricingModal: true,
    });
    expect(globalLogic.generateContentId).not.toHaveBeenCalled();
    expect(globalLogic.saveNoteToPage).not.toHaveBeenCalled();
  });

  it("saves a new note, clears the new note editor and focuses it", async () => {
    const onNewNoteId = vi.fn();
    const { logic, globalLogic, active } = await setupSave({
      page: buildPageEntity(CONTENT_ID),
    });

    await expect(logic.saveNote({ onNewNoteId })).resolves.toBe("new-note-1");

    expect(globalLogic.generateContentId).toHaveBeenCalledWith("annotation");
    expect(onNewNoteId).toHaveBeenCalledWith("new-note-1");
    expect(globalLogic.saveNoteToPage.mock.calls).toEqual([
      [content, CONTENT_ID, "new-note-1", false, undefined],
    ]);
    expect(globalLogic.setActiveEditorId).toHaveBeenCalledWith(null);
    expect(active.calls).toEqual(["clearContent", "focus"]);
  });

  it("saves an edited note as private and keeps the other editor content", async () => {
    const { logic, globalLogic, active, newNoteEditor, globalState } =
      await setupSave({ editor: { id: "notes-list-note-1" } });
    globalState.contentEntities["note-1"] = buildAnnotationEntity(
      "note-1",
      "Old",
    );
    logic.setEditMode("note-1", "edit");

    await expect(
      logic.saveNote({ id: "note-1", saveAsPrivate: true }),
    ).resolves.toBe("note-1");

    expect(logic.state.editModes).toEqual({ "note-1": "view" });
    expect(globalLogic.generateContentId).not.toHaveBeenCalled();
    expect(globalLogic.saveNoteToPage.mock.calls).toEqual([
      [content, CONTENT_ID, "note-1", true, { private: true }],
    ]);
    expect(active.calls).toEqual([]);
    expect(newNoteEditor.calls).toEqual(["focus"]);
  });

  it("saves nothing from an empty editor or an editor without content", async () => {
    const empty = await setupSave({ editor: { isEmpty: true } });
    const noContent = await setupSave({ editor: { content: undefined } });
    const noEditor = await setupSave();
    noEditor.globalLogic.getActiveEditor.mockReturnValue(null);

    for (const test of [empty, noContent, noEditor]) {
      await expect(test.logic.saveNote({})).resolves.toBeUndefined();
      expect(test.globalLogic.saveNoteToPage).not.toHaveBeenCalled();
      expect(test.active.calls).toEqual([]);
    }
  });

  it("saves a reply to an annotation in the cache of the annotation", async () => {
    const { logic, globalLogic, globalState } = await setupSave({
      page: buildAnnotationEntity(CONTENT_ID, "Parent"),
      sourceContext: { sharedResourceId: "shared-1" },
      sources: [buildSharedSource("shared-1")],
    });
    globalState.contentEntities["reply-1"] = buildAnnotationEntity(
      "reply-1",
      "Reply",
    );

    await logic.saveNote({ id: "reply-1", saveAsPrivate: true });

    expect(globalLogic.saveNoteToPage.mock.calls[0]?.slice(1, 4)).toEqual([
      CONTENT_ID,
      "reply-1",
      true,
    ]);
    expect(globalLogic.saveNoteToPage.mock.calls[0]?.[4]).toEqual({
      referenceCacheKey: CONTENT_ID,
      skipAutoSourceReference: true,
      private: true,
    });
  });

  it("saves a note into the selected shared source that the user can write", async () => {
    const { logic, globalLogic, globalState } = await setupSave({
      sourceContext: { sharedResourceId: "shared-1" },
      sources: [buildSharedSource("shared-1")],
    });
    globalState.contentEntities["note-1"] = buildAnnotationEntity(
      "note-1",
      "Old",
    );

    await logic.saveNote({ id: "note-1" });

    expect(globalLogic.saveNoteToPage.mock.calls[0]?.slice(1, 4)).toEqual([
      CONTENT_ID,
      "note-1",
      true,
    ]);
    expect(globalLogic.saveNoteToPage.mock.calls[0]?.[4]).toEqual({
      sharedResourceId: "shared-1",
      referenceCacheKey: buildSharedNotesReferenceKey({
        sharedResourceId: "shared-1",
        contentId: CONTENT_ID,
      }),
    });
    expect(logic.state.selectedSource).toEqual({
      type: "sharedResource",
      sharedResourceId: "shared-1",
    });
  });

  it("saves a note as the user's own note from a read-only shared source", async () => {
    const { logic, globalLogic } = await setupSave({
      sourceContext: { sharedResourceId: "shared-1" },
      sources: [buildSharedSource("shared-1", { currentUserRole: "viewer" })],
    });

    await logic.saveNote({ saveAsPrivate: true });

    expect(globalLogic.saveNoteToPage.mock.calls[0]?.[4]).toEqual({
      private: true,
    });
    expect(logic.state).toMatchObject({
      selectedSource: { type: "my" },
      selectedSharedSourceNotesLoadState: "pristine",
    });
  });

  it("finishes the save but leaves the editors after the notes list closes", async () => {
    const { logic, globalLogic, active } = await setupSave();
    let finishSave = () => {};
    globalLogic.saveNoteToPage.mockImplementation(
      () => new Promise<void>((resolve) => (finishSave = resolve)),
    );

    const saving = logic.saveNote({});
    await vi.waitFor(() =>
      expect(globalLogic.saveNoteToPage).toHaveBeenCalled(),
    );
    await logic.cleanup();
    finishSave();

    await expect(saving).resolves.toBe("new-note-1");
    expect(globalLogic.setActiveEditorId).not.toHaveBeenCalledWith(null);
    expect(active.calls).toEqual(["clearContent"]);
  });
});

it.each([
  ["another page", { contentEntityId: "page-2" }],
  ["another source", {}],
])("keeps %s selected when a shared save finishes", async (_change, change) => {
  const { logic, globalLogic, initialInputs } = await setupSave({
    sourceContext: { sharedResourceId: "shared-1" },
    sources: [buildSharedSource("shared-1")],
  });
  const gate = Promise.withResolvers<void>();
  globalLogic.saveNoteToPage.mockImplementation(() => gate.promise);
  const saving = logic.saveNote({});
  await vi.waitFor(() => expect(globalLogic.saveNoteToPage).toHaveBeenCalled());
  logic.receiveInputs({
    ...initialInputs,
    ...change,
    sourceContext: undefined,
  });
  await logic.selectMyNotes();
  globalLogic.setActiveEditorId.mockClear();
  gate.resolve();
  await saving;
  expect(logic.state.selectedSource).toEqual({ type: "my" });
  expect(globalLogic.setActiveEditorId).toHaveBeenCalledTimes(
    "contentEntityId" in change ? 0 : 1,
  );
});

it("keeps the shared source when a save gives the page a new ID", async () => {
  const page = { ...savedPage, external_id: "x" } as ContentEntity;
  const { logic, globalLogic, globalState, initialInputs } = await setupSave({
    page,
    sourceContext: { sharedResourceId: "shared-1" },
    sources: [buildSharedSource("shared-1")],
  });
  globalLogic.saveNoteToPage.mockImplementation(async () => {
    globalState.contentEntities = {
      "saved-page": { ...page, id: "saved-page" },
    };
    logic.receiveInputs({
      ...initialInputs,
      contentEntityId: "saved-page",
      sourceContext: undefined,
    });
    await logic.selectMyNotes();
  });
  await logic.saveNote({});
  expect(logic.state.selectedSource).toEqual({
    type: "sharedResource",
    sharedResourceId: "shared-1",
  });
  expect(globalLogic.setActiveEditorId).toHaveBeenLastCalledWith(null);
});

describe("NotesListLogic unsaved notes retry", () => {
  it("saves the unsaved notes again and marks the saved notes", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest();

    await logic.retryUnsavedNotes([]);
    await logic.retryUnsavedNotes(["note-1"]);
    await logic.retryUnsavedNotes(["note-2"]);

    expect(globalLogic.retryUnsavedAnnotationSaves.mock.calls).toEqual([
      [["note-1"]],
      [["note-2"]],
    ]);
    expect(logic.state).toMatchObject({
      unsavedNotesRetryState: "success",
      unsavedNotesRetryError: null,
      succeededUnsavedNoteRetryIds: { "note-1": true, "note-2": true },
    });
  });

  it("shows an error when a note is still not saved", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest();
    globalLogic.retryUnsavedAnnotationSaves.mockResolvedValue({
      succeeded: ["note-1"],
      failed: ["note-2"],
    });

    await expect(
      logic.retryUnsavedNotes(["note-1", "note-2"]),
    ).resolves.toBeUndefined();

    expect(logic.state).toMatchObject({
      unsavedNotesRetryState: "error",
      unsavedNotesRetryError: "Some notes could not be saved.",
      succeededUnsavedNoteRetryIds: { "note-1": true },
    });
  });

  it("gives the error of a failed retry to the caller", async () => {
    const error = new Error("offline");
    const { logic, globalLogic } = await setupNotesListLogicTest();
    globalLogic.retryUnsavedAnnotationSaves.mockRejectedValue(error);

    await expect(logic.retryUnsavedNotes(["note-1"])).rejects.toBe(error);

    expect(logic.state.unsavedNotesRetryState).toBe("error");
  });

  it("starts no second retry while a retry runs", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest();
    let finish = () => {};
    globalLogic.retryUnsavedAnnotationSaves.mockImplementation(
      (noteIds) =>
        new Promise((resolve) => {
          finish = () => resolve({ succeeded: noteIds, failed: [] });
        }),
    );

    const first = logic.retryUnsavedNotes(["note-1"]);
    await logic.retryUnsavedNotes(["note-2"]);
    finish();
    await first;

    expect(globalLogic.retryUnsavedAnnotationSaves).toHaveBeenCalledTimes(1);
  });
});

describe("NotesListLogic note actions", () => {
  it("deletes a note only after the user confirms", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest();

    const cancelled = logic.deleteNote("note-1");
    await expect
      .poll(() => logic.plugins.confirmation.state.request)
      .not.toBeNull();
    logic.plugins.confirmation.cancel();
    await cancelled;
    const confirmed = logic.deleteNote("note-1");
    await expect
      .poll(() => logic.plugins.confirmation.state.request)
      .not.toBeNull();
    logic.plugins.confirmation.confirm();
    await confirmed;

    expect(globalLogic.deleteAnnotation.mock.calls).toEqual([["note-1"]]);
  });

  it("sets a note private in the writable shared source", async () => {
    const { logic, globalLogic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { sharedResourceId: "shared-1" } },
      loadNotesForContentId: async () =>
        referencesWithSources([buildSharedSource("shared-1")]),
    });
    const note = buildAnnotationEntity("note-1", "A", { private: true });

    logic.applyNotePrivacyToggleValue(note, null);
    logic.applyNotePrivacyToggleValue(note, "private");
    logic.applyNotePrivacyToggleValue(note, "other");

    expect(globalLogic.setNotePrivate.mock.calls).toEqual([
      ["note-1", false, { sharedResourceId: "shared-1" }],
      ["note-1", false, { sharedResourceId: "shared-1" }],
    ]);
  });
});

describe("NotesListLogic notes export", () => {
  const notes = [
    buildAnnotationEntity("note-1", "First"),
    buildAnnotationEntity("note-2", "Second"),
  ];

  it("copies the notes as Markdown and shows the copy feedback for a time", async () => {
    const { logic, clipboard } = await setupNotesListLogicTest();
    vi.useFakeTimers();

    await expect(logic.exportVisibleNotes("markdown", notes)).resolves.toBe(
      true,
    );

    expect(clipboard.copyText.mock.calls).toEqual([
      ["First\n\n=========\n\nSecond"],
    ]);
    expect(logic.state).toMatchObject({
      isExportCopied: true,
      exportNotesState: "success",
    });
    vi.advanceTimersByTime(2499);
    expect(logic.state.isExportCopied).toBe(true);
    vi.advanceTimersByTime(1);
    expect(logic.state.isExportCopied).toBe(false);
  });

  it("shows the copy feedback of a second export for its full time", async () => {
    const { logic } = await setupNotesListLogicTest();
    vi.useFakeTimers();

    await logic.exportVisibleNotes("markdown", notes);
    vi.advanceTimersByTime(2000);
    await logic.exportVisibleNotes("markdown", notes);
    vi.advanceTimersByTime(600);

    expect(logic.state.isExportCopied).toBe(true);
    vi.advanceTimersByTime(1900);
    expect(logic.state.isExportCopied).toBe(false);
  });

  it("copies the parent page of a note before its text", async () => {
    const { logic, clipboard } = await setupNotesListLogicTest({
      globalState: {
        user: { id: "user-1" },
        contentEntities: { "page-1": buildPageEntity("page-1") },
        referencesByContentEntityId: {
          "note-1": { contentEntityIds: [{ id: "page-1" }] },
        },
      },
    });

    await logic.exportVisibleNotes("markdown", notes.slice(0, 1));

    expect(clipboard.copyText.mock.calls).toEqual([
      ["Article page-1\nhttps://en.wikipedia.org/wiki/page-1\nFirst"],
    ]);
  });

  it("copies the notes as HTML or as rich text", async () => {
    const { logic, clipboard } = await setupNotesListLogicTest();

    await logic.exportVisibleNotes("html", notes.slice(0, 1));
    await logic.exportVisibleNotes("rich-text", notes.slice(0, 1));

    expect(clipboard.copyText.mock.calls).toEqual([["<p>First</p>"]]);
    expect(clipboard.copyRichContent.mock.calls).toEqual([
      [{ html: "<p>First</p>", plainText: "First" }, { fallbackText: "First" }],
    ]);
  });

  it("copies nothing without note text", async () => {
    const { logic, clipboard } = await setupNotesListLogicTest();

    await expect(logic.exportVisibleNotes("markdown", [])).resolves.toBe(false);

    expect(clipboard.copyText).not.toHaveBeenCalled();
  });

  it("shows and logs a failed copy", async () => {
    const error = new Error("denied");
    const { logic, clipboard, logger } = await setupNotesListLogicTest();
    clipboard.copyText.mockRejectedValue(error);

    await expect(logic.exportVisibleNotes("markdown", notes)).resolves.toBe(
      false,
    );

    expect(logic.state).toMatchObject({
      exportNotesState: "error",
      isExportCopied: false,
    });
    expect(logger.error).toHaveBeenCalledWith("Error exporting notes", {
      error,
    });
  });

  it("still copies the notes after the notes list closes", async () => {
    const { logic, clipboard } = await setupNotesListLogicTest();
    await logic.cleanup();

    await expect(logic.exportVisibleNotes("markdown", notes)).resolves.toBe(
      true,
    );

    expect(clipboard.copyText).toHaveBeenCalledTimes(1);
    expect(logic.state.isExportCopied).toBe(false);
  });

  it("clears the copy feedback when the content changes", async () => {
    const { logic, initialInputs } = await setupNotesListLogicTest();
    await logic.exportVisibleNotes("markdown", notes);

    logic.receiveInputs({ ...initialInputs, contentEntityId: "content-2" });

    await expect.poll(() => logic.state.isExportCopied).toBe(false);
  });
});

describe("NotesListLogic shared source selectors", () => {
  const source = buildSharedSource("shared-1", {
    ownerUserId: "owner-1",
    participants: [
      { userId: "writer-1", role: "writer" },
      { userId: "viewer-1", role: "viewer" },
      { userId: "owner-1", role: "writer" },
    ],
  });

  it("gives the source context and the nested notes context of a source", async () => {
    const onOpenNestedNotes = vi.fn();
    const { logic } = await setupNotesListLogicTest({
      inputs: { sourceContext: { sharedResourceId: "shared-1" } },
      loadNotesForContentId: async () => referencesWithSources([source]),
    });

    expect(logic.getSharedNoteSourceContext("shared-1")).toEqual({
      sharedResourceId: "shared-1",
      authorUserIds: ["owner-1", "writer-1"],
    });
    expect(logic.getSharedNoteSourceContext("shared-2")).toEqual({
      sharedResourceId: "shared-2",
    });
    logic.openNestedNotes("note-1", onOpenNestedNotes);
    expect(onOpenNestedNotes).toHaveBeenCalledWith("note-1", {
      sharedResourceId: "shared-1",
      authorUserIds: ["owner-1", "writer-1"],
    });
    expect(logic.getSelectedReferenceCacheKey()).toBe(
      buildSharedNotesReferenceKey({
        sharedResourceId: "shared-1",
        contentId: CONTENT_ID,
      }),
    );
    expect(logic.getWritableSelectedSharedResourceId()).toBe("shared-1");
  });

  it("gives no nested context and no writable source for my notes or a read-only source", async () => {
    const onOpenNestedNotes = vi.fn();
    const mine = await setupNotesListLogicTest();
    const readOnly = await setupNotesListLogicTest({
      inputs: { sourceContext: { sharedResourceId: "shared-1" } },
      loadNotesForContentId: async () =>
        referencesWithSources([{ ...source, currentUserRole: "viewer" }]),
    });

    mine.logic.openNestedNotes("note-1", onOpenNestedNotes);
    expect(onOpenNestedNotes).toHaveBeenCalledWith("note-1");
    expect(mine.logic.getSelectedReferenceCacheKey()).toBe(CONTENT_ID);
    expect(mine.logic.getWritableSelectedSharedResourceId()).toBeUndefined();
    expect(
      readOnly.logic.getWritableSelectedSharedResourceId(),
    ).toBeUndefined();
  });

  it("renames a shared source in every content cache", async () => {
    const { logic } = await setupNotesListLogicTest({
      loadNotesForContentId: async () =>
        referencesWithSources([source, buildSharedSource("shared-2")]),
    });

    logic.updateSharedNoteSourceTitle("shared-1", "  New title ");

    expect(logic.state.sharedNoteSources.map((item) => item.title)).toEqual([
      "New title",
      undefined,
    ]);
    expect(
      logic.state.sharedNoteSourcesByContentEntityId[CONTENT_ID]?.[0]?.title,
    ).toBe("New title");
    logic.updateSharedNoteSourceTitle("shared-1", " ");
    expect(logic.state.sharedNoteSources[0]?.title).toBeNull();
  });
});
