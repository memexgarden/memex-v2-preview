// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import {
  buildEditor,
  buildSharedSource,
  referencesWithSources,
  CONTENT_ID,
  setupNotesListLogicTest,
} from "./test-notes-list-logic";

it("releases initialization while the shared restore is still pending", async () => {
  const restore = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const { logic } = await setupNotesListLogicTest({
    skipInitialize: true,
    loadUnsavedAnnotationSaves: () => {
      started.resolve();
      return restore.promise;
    },
  });
  const initialized = logic.initialize().catch((error: Error) => error);
  await started.promise;
  await logic.cleanup();
  expect(await initialized).toBeInstanceOf(Error);
  restore.resolve();
});

it("releases a reader without waiting for a selected source", async () => {
  const { logic, globalLogic } = await setupNotesListLogicTest();
  const read = Promise.withResolvers<ContentReferences | void>();
  globalLogic.loadNotesForContentId.mockReturnValueOnce(read.promise);
  const pending = logic.selectSharedNoteSource(crypto.randomUUID());
  await logic.cleanup();
  await pending;
  read.resolve();
});

it("keeps a manual source choice when discovery finishes later", async () => {
  const first = crypto.randomUUID();
  const next = crypto.randomUUID();
  const { logic, listSharedNoteSourcesForContent } =
    await setupNotesListLogicTest({
      inputs: { sourceContext: { sharedResourceId: first } },
      globalState: { user: { id: crypto.randomUUID() } },
    });
  const discovery = Promise.withResolvers<{ sources: [] }>();
  listSharedNoteSourcesForContent.mockReturnValueOnce(discovery.promise);
  const refresh = logic.refreshSharedNoteSourcesForCurrentContent();
  await logic.selectSharedNoteSource(next);
  discovery.resolve({ sources: [] });
  await refresh;
  expect(logic.getSelectedSharedResourceId()).toBe(next);
  expect(logic.state.selectedSharedSourceNotesLoadState).toBe("success");
});

it("discards an old account's failure after the content changes", async () => {
  const { logic, globalLogic, globalState, initialInputs } =
    await setupNotesListLogicTest();
  const read = Promise.withResolvers<void>();
  globalLogic.loadNotesForContentId.mockReturnValueOnce(read.promise);
  const pending = logic.selectMyNotes();
  globalState.user = { id: crypto.randomUUID() };
  logic.receiveInputs({
    ...initialInputs,
    contentEntityId: crypto.randomUUID(),
  });
  await pending;
  read.reject(new Error());
  await expect.poll(() => logic.state.notesLoadState).toBe("success");
  expect(logic.state.notesLoadError).toBeNull();
});

it("finishes a submitted note after reload and cleanup", async () => {
  const page = buildPageEntity(CONTENT_ID);
  const { logic, globalLogic, initialInputs } = await setupNotesListLogicTest({
    globalState: { contentEntities: { [page.id]: page } },
  });
  const editor = buildEditor();
  globalLogic.getActiveEditor.mockReturnValue(editor.editor);
  const write = Promise.withResolvers<void>();
  globalLogic.saveNoteToPage.mockReturnValueOnce(write.promise);
  const id = crypto.randomUUID();
  const submitted = logic.saveNote({ id });
  logic.receiveInputs({ ...initialInputs, forceLoadRequestKey: 1 });
  await logic.cleanup();
  write.resolve();
  expect(await submitted).toBe(id);
});

it("hides the previous public notes while a new token loads", async () => {
  const { logic, globalLogic, initialInputs } = await setupNotesListLogicTest({
    inputs: { sourceContext: { publicToken: crypto.randomUUID() } },
  });
  const next = {
    ...initialInputs,
    sourceContext: { publicToken: crypto.randomUUID() },
  };
  const read = Promise.withResolvers<void>();
  globalLogic.loadNotesForContentId.mockReturnValueOnce(read.promise);
  logic.receiveInputs(next);
  expect(logic.state.loadedAccess).toBeNull();
  await expect.poll(() => logic.state.notesLoadState).toBe("running");
  read.resolve();
  await expect
    .poll(() => logic.state.loadedAccess?.sourceContext)
    .toEqual(next.sourceContext);
});

it("stops waiting for source discovery after cleanup", async () => {
  const { logic, listSharedNoteSourcesForContent } =
    await setupNotesListLogicTest({
      globalState: { user: { id: crypto.randomUUID() } },
    });
  const read = Promise.withResolvers<{ sources: [] }>();
  listSharedNoteSourcesForContent.mockReturnValueOnce(read.promise);
  const pending = logic.refreshSharedNoteSourcesForCurrentContent();
  await logic.cleanup();
  await pending;
  read.resolve({ sources: [] });
});

async function setupPendingSharedSave() {
  const shared = crypto.randomUUID();
  const page = buildPageEntity(CONTENT_ID);
  const next = buildPageEntity(crypto.randomUUID());
  const setup = await setupNotesListLogicTest({
    globalState: { contentEntities: { [page.id]: page, [next.id]: next } },
    loadNotesForContentId: async () =>
      referencesWithSources([buildSharedSource(shared)]),
  });
  const { logic, globalLogic, editors, initialInputs } = setup;
  await logic.selectSharedNoteSource(shared);
  globalLogic.getActiveEditor.mockReturnValue(buildEditor().editor);
  const newNoteEditor = buildEditor({ id: DEFAULT_NOTES_EDITOR_ID });
  editors[DEFAULT_NOTES_EDITOR_ID] = newNoteEditor.editor;
  const write = Promise.withResolvers<void>();
  globalLogic.saveNoteToPage.mockReturnValueOnce(write.promise);
  const id = crypto.randomUUID();
  const submitted = logic.saveNote({ id });
  await expect.poll(() => globalLogic.saveNoteToPage.mock.calls.length).toBe(1);
  const openNextPage = () =>
    logic.receiveInputs({ ...initialInputs, contentEntityId: next.id });
  return { ...setup, id, submitted, write, openNextPage, newNoteEditor };
}

it("keeps the source of the next page when a shared save finishes", async () => {
  const { logic, id, submitted, write, openNextPage } =
    await setupPendingSharedSave();
  openNextPage();
  expect(logic.state.selectedSource).toEqual({ type: "my" });
  write.resolve();
  expect(await submitted).toBe(id);
  expect(logic.state.selectedSource).toEqual({ type: "my" });
});

it("keeps a source that the reader picks while a shared save runs", async () => {
  const { logic, submitted, write } = await setupPendingSharedSave();
  await logic.selectMyNotes();
  write.resolve();
  await submitted;
  expect(logic.state.selectedSource).toEqual({ type: "my" });
});

it("leaves the editor of the next page alone when a save finishes", async () => {
  const { globalLogic, submitted, write, openNextPage, newNoteEditor } =
    await setupPendingSharedSave();
  openNextPage();
  write.resolve();
  await submitted;
  expect(globalLogic.setActiveEditorId).not.toHaveBeenCalledWith(null);
  expect(newNoteEditor.calls).toEqual([]);
});
