import { expect, it, onTestFinished, vi } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import {
  buildSavedPage,
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import type { NotesListProps } from "../utils/logic-types";
import { NotesListLogic } from "./notes-list-logic";
import { buildEditor, buildSharedSource } from "./test-notes-list-logic";

const OWN_NOTES = "get_current_user_page_annotations_grouped";
const SOURCES = "list-shared-note-sources-for-content";
const empty: ContentReferences = { contentEntities: [], tagEntities: [] };

/** A notes list of the first user on a saved page with one own note. */
async function setupNotesList(options?: {
  signedOut?: boolean;
  sourceContext?: NotesListProps["sourceContext"];
}) {
  const app = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
    signedOut: options?.signedOut,
  });
  const { globalLogic, cloud, modules } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  cloud.setMockResponse(SOURCES, { sources: [] });

  let inputs: Partial<NotesListProps> = {
    contentEntityId: page,
    sourceContext: options?.sourceContext,
  };
  const withAccount = () =>
    ({
      ...inputs,
      currentUserId: globalLogic.state.user?.id,
      hasAuthSession: globalLogic.state.hasAuthSession,
      cachedPublicToken:
        globalLogic.state.publicTokenByContentEntityId[inputs.contentEntityId!],
    }) as NotesListProps;
  const logic = new NotesListLogic({
    globalLogic,
    storage: {},
    services: {
      logger: app.logger,
      runtimeConfig: createAppRuntimeConfig(),
    },
    bgModules: {
      search: modules.search.remoteInterface,
      errorHandling: modules.errorHandling,
    },
    initialInputs: withAccount(),
  } as never);
  onTestFinished(() => logic.cleanup());
  const receive = (change: Partial<NotesListProps>) => {
    inputs = { ...inputs, ...change };
    logic.receiveInputs(withAccount());
  };
  const newNoteEditor = buildEditor({
    id: DEFAULT_NOTES_EDITOR_ID,
    content: { type: "doc", content: [{ type: "paragraph" }] },
  });
  const openNewNote = () => {
    globalLogic.registerEditor(
      DEFAULT_NOTES_EDITOR_ID,
      newNoteEditor.editor as never,
    );
    globalLogic.setActiveEditorId(DEFAULT_NOTES_EDITOR_ID);
  };
  const noteIds = () =>
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds.map(
      ({ id }) => id,
    );
  return {
    ...app,
    logic,
    note,
    externalId,
    receive,
    newNoteEditor,
    openNewNote,
    noteIds,
  };
}

it("releases initialization while the shared restore is still pending", async () => {
  const { logic, webExtAPIs } = await setupNotesList();
  const restore = Promise.withResolvers<Record<string, unknown>>();
  const read = vi
    .spyOn(webExtAPIs.storage.local, "get")
    .mockImplementationOnce(() => restore.promise);
  const initialized = logic.initialize().catch((error: Error) => error);
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  await logic.cleanup();
  expect(await initialized).toBeInstanceOf(Error);
  restore.resolve({});
});

it("releases a reader without waiting for a selected source", async () => {
  const { logic, holdNext } = await setupNotesList();
  await logic.initialize();
  const read = holdNext(OWN_NOTES);
  const pending = logic.selectSharedNoteSource(crypto.randomUUID());
  await read.reached;
  await logic.cleanup();
  await pending;
  expect(logic.state.selectedSharedSourceNotesLoadState).toBe("running");
});

it("keeps a manual source choice when discovery finishes later", async () => {
  const { logic, cloud } = await setupNotesList({
    sourceContext: { sharedResourceId: crypto.randomUUID() },
  });
  await logic.initialize();
  const discovery = holdCloudCalls(cloud, SOURCES);
  const next = crypto.randomUUID();
  const refresh = logic.refreshSharedNoteSourcesForCurrentContent();
  const { reply } = await discovery.next();
  await logic.selectSharedNoteSource(next);
  reply.resolve({ sources: [] });
  await refresh;
  expect(logic.getSelectedSharedResourceId()).toBe(next);
  expect(logic.state.selectedSharedSourceNotesLoadState).toBe("success");
});

it("discards an old account's failure after the content changes", async () => {
  const { logic, globalLogic, holdNext, receive, switchTo, ...app } =
    await setupNotesList();
  await logic.initialize();
  const read = holdNext(OWN_NOTES);
  const pending = logic.selectSharedNoteSource(crypto.randomUUID());
  await read.reached;
  await switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  receive({ contentEntityId: crypto.randomUUID() });
  await pending;
  read.fail(new Error("Connection closed"));
  await expect.poll(() => logic.state.notesLoadState).toBe("success");
  expect(logic.state.notesLoadError).toBeNull();
  expect(logic.state.selectedSharedSourceNotesLoadError).toBeNull();
});

it("finishes a submitted note after reload and cleanup", async () => {
  const { logic, cloud, openNewNote, receive, globalLogic } =
    await setupNotesList();
  await logic.initialize();
  openNewNote();
  const saves = holdCloudCalls<{ data: { id: string } }>(
    cloud,
    "save-content-entity",
  );
  const id = crypto.randomUUID();
  const submitted = logic.saveNote({ id });
  const { input, reply } = await saves.next();
  receive({ forceLoadRequestKey: 1 });
  await logic.cleanup();
  reply.resolve({ entities: [] });
  expect(await submitted).toBe(id);
  expect(input.data.id).toBe(id);
  expect(globalLogic.state.contentEntities[id]).toMatchObject({
    unsaved: false,
  });
});

it("hides the previous public notes while a new token loads", async () => {
  const { logic, cloud, receive } = await setupNotesList({
    signedOut: true,
    sourceContext: { publicToken: crypto.randomUUID() },
  });
  cloud.setMockResponse("get-references-for-content-id", empty);
  await logic.initialize();
  expect(logic.state.notesLoadState).toBe("success");
  const reads = holdCloudCalls(cloud, "get-references-for-content-id");
  const sourceContext = { publicToken: crypto.randomUUID() };
  receive({ sourceContext });
  expect(logic.state.loadedAccess).toBeNull();
  const { reply } = await reads.next();
  expect(logic.state.notesLoadState).toBe("running");
  reply.resolve(empty);
  await expect
    .poll(() => logic.state.loadedAccess?.sourceContext)
    .toEqual(sourceContext);
});

it("stops waiting for source discovery after cleanup", async () => {
  const { logic, cloud } = await setupNotesList();
  await logic.initialize();
  const discovery = holdCloudCalls(cloud, SOURCES);
  const pending = logic.refreshSharedNoteSourcesForCurrentContent();
  await discovery.next();
  await logic.cleanup();
  await pending;
  expect(logic.state.sharedNoteSourcesLoadState).toBe("running");
});

it.each(["finishes", "fails"])(
  "shows a submitted note while a forced reload runs and after it %s",
  async (outcome) => {
    const { logic, cloud, openNewNote, receive, noteIds, note, ...app } =
      await setupNotesList();
    await logic.initialize();
    openNewNote();
    const saves = holdCloudCalls(cloud, "save-content-entity");
    const id = crypto.randomUUID();
    const submitted = logic.saveNote({ id });
    const { reply } = await saves.next();
    const read = app.holdNext(OWN_NOTES);
    receive({ forceLoadRequestKey: 1 });
    await read.reached;
    expect(logic.state.loadedAccess).not.toBeNull();
    expect(noteIds()?.toSorted()).toEqual([id, note].toSorted());
    if (outcome === "fails") read.fail(new Error("Connection closed"));
    else read.release();
    await expect
      .poll(() => logic.state.notesLoadState)
      .toBe(outcome === "fails" ? "error" : "success");
    expect(logic.state.loadedAccess).not.toBeNull();
    expect(noteIds()?.toSorted()).toEqual([id, note].toSorted());
    reply.resolve({ entities: [] });
    await submitted;
  },
);

it("shows the cached own notes of the next page while its shared source loads", async () => {
  const { logic, globalLogic, holdNext, receive, ...app } =
    await setupNotesList();
  await logic.initialize();
  const next = await seedOwnNote(app);
  await globalLogic.loadNotesForContentId(next.page, true, null);
  const read = holdNext(OWN_NOTES);
  receive({
    contentEntityId: next.page,
    sourceContext: { sharedResourceId: crypto.randomUUID() },
  });
  await read.reached;
  await logic.selectMyNotes();
  expect(logic.state.loadedAccess?.contentEntityId).toBe(next.page);
  expect(logic.state.selectedSource).toEqual({ type: "my" });
});

it("shows the page again when the first read of a public link fails", async () => {
  const { logic, cloud } = await setupNotesList({
    signedOut: true,
    sourceContext: { publicToken: crypto.randomUUID() },
  });
  cloud.setMockResponse("get-references-for-content-id", async () => {
    throw new Error("Connection closed");
  });
  await logic.initialize();
  expect(logic.state.notesLoadState).toBe("error");
  expect(logic.state.loadedAccess).not.toBeNull();
});

async function setupPendingSharedSave() {
  const setup = await setupNotesList();
  const { logic, cloud, globalLogic, receive, openNewNote, newNoteEditor } =
    setup;
  const shared = crypto.randomUUID();
  cloud.setMockResponse(SOURCES, { sources: [buildSharedSource(shared)] });
  await logic.initialize();
  await logic.refreshSharedNoteSourcesForCurrentContent();
  await logic.selectSharedNoteSource(shared);
  openNewNote();
  const saves = holdCloudCalls<{ sharedResourceId?: string }>(
    cloud,
    "save-content-entity",
  );
  const id = crypto.randomUUID();
  const submitted = logic.saveNote({ id });
  const { input, reply } = await saves.next();
  expect(input.sharedResourceId).toBe(shared);
  newNoteEditor.calls.length = 0;
  const finishSave = () => {
    reply.resolve({ entities: [] });
    return submitted;
  };
  const openPage = (externalId: string) => {
    const next = buildSavedPage(crypto.randomUUID(), externalId);
    globalLogic.addContentEntitiesToCache([next]);
    receive({ contentEntityId: next.id });
  };
  return { ...setup, id, shared, finishSave, openPage };
}

it("keeps the source and editor of the next page when a shared save finishes", async () => {
  const { logic, globalLogic, id, finishSave, openPage, newNoteEditor } =
    await setupPendingSharedSave();
  openPage("next-page");
  expect(logic.state.selectedSource).toEqual({ type: "my" });
  expect(await finishSave()).toBe(id);
  expect(logic.state.selectedSource).toEqual({ type: "my" });
  expect(globalLogic.state.activeEditorId).toBe(DEFAULT_NOTES_EDITOR_ID);
  expect(newNoteEditor.calls).toEqual([]);
});

it("keeps a source that the reader picks while a shared save runs", async () => {
  const { logic, finishSave } = await setupPendingSharedSave();
  await logic.selectMyNotes();
  await finishSave();
  expect(logic.state.selectedSource).toEqual({ type: "my" });
});

it("keeps the shared source and focus when a save gives the page a new ID", async () => {
  const { logic, globalLogic, shared, finishSave, openPage, ...setup } =
    await setupPendingSharedSave();
  openPage(setup.externalId);
  expect(logic.state.selectedSource).toEqual({ type: "my" });
  await finishSave();
  expect(logic.state.selectedSource).toEqual({
    type: "sharedResource",
    sharedResourceId: shared,
  });
  expect(globalLogic.state.activeEditorId).toBeUndefined();
  expect(setup.newNoteEditor.calls).toEqual(["focus"]);
});

it.each([
  { order: "before", source: "my" },
  { order: "before", source: "same" },
  { order: "before", source: "other" },
  { order: "after", source: "my" },
  { order: "after", source: "other" },
])(
  "keeps the $source source picked $order a save gives the page a new ID",
  async ({ order, source }) => {
    const { logic, shared, finishSave, openPage, externalId } =
      await setupPendingSharedSave();
    const picked = source === "same" ? shared : crypto.randomUUID();
    if (order === "after") openPage(externalId);
    if (source === "my") await logic.selectMyNotes();
    else await logic.selectSharedNoteSource(picked);
    if (order === "before") openPage(externalId);
    await finishSave();
    expect(logic.getSelectedSharedResourceId()).toBe(
      source === "my" ? undefined : picked,
    );
    if (source !== "my")
      await vi.waitFor(() =>
        expect(logic.state.selectedSharedSourceNotesLoadState).toBe("success"),
      );
  },
);
