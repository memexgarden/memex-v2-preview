import { expect, it, vi } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  buildSavedPage,
  holdCloudCalls,
  seedOwnNote,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import { setupNotesList, SOURCES } from "./test-notes-list-app";
import { buildSharedSource } from "./test-notes-list-logic";

runOnTestServer();

const OWN_NOTES = "get_current_user_page_annotations_grouped";
const empty: ContentReferences = { contentEntities: [], tagEntities: [] };

const savedIds = async (
  { saved }: ReturnType<typeof watchCloudCalls>,
  { first }: Awaited<ReturnType<typeof setupNotesList>>,
) => (await saved(first.user.id)).map(({ id }) => id);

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
  const { logic, globalLogic, holdNext, changeInputs, switchTo, ...app } =
    await setupNotesList();
  await logic.initialize();
  const read = holdNext(OWN_NOTES);
  const pending = logic.selectSharedNoteSource(crypto.randomUUID());
  await read.reached;
  await switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  logic.receiveInputs(changeInputs({ contentEntityId: crypto.randomUUID() }));
  await pending;
  read.fail(new Error("Connection closed"));
  await expect.poll(() => logic.state.notesLoadState).toBe("success");
  expect(logic.state.notesLoadError).toBeNull();
  expect(logic.state.selectedSharedSourceNotesLoadError).toBeNull();
});

it("finishes a submitted note after reload and cleanup", async () => {
  const app = await setupNotesList();
  const { logic, openNewNote, changeInputs, globalLogic } = app;
  const server = watchCloudCalls(app);
  await logic.initialize();
  openNewNote();
  const save = server.holdRequest("save-content-entity");
  const id = crypto.randomUUID();
  const submitted = logic.saveNote({ id });
  await save.reached;
  logic.receiveInputs(changeInputs({ forceLoadRequestKey: 1 }));
  await logic.cleanup();
  save.release();
  expect(await submitted).toBe(id);
  expect(await savedIds(server, app)).toContain(id);
  expect(globalLogic.state.contentEntities[id]).toMatchObject({
    unsaved: false,
  });
});

it("hides the previous public notes while a new token loads", async () => {
  const { logic, cloud, changeInputs } = await setupNotesList({
    signedOut: true,
    sourceContext: { publicToken: crypto.randomUUID() },
  });
  cloud.setMockResponse("get-references-for-content-id", empty);
  await logic.initialize();
  expect(logic.state.notesLoadState).toBe("success");
  const reads = holdCloudCalls(cloud, "get-references-for-content-id");
  const sourceContext = { publicToken: crypto.randomUUID() };
  logic.receiveInputs(changeInputs({ sourceContext }));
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
    const app = await setupNotesList();
    const { logic, openNewNote, changeInputs, noteIds, note } = app;
    const server = watchCloudCalls(app);
    await logic.initialize();
    openNewNote();
    const save = server.holdRequest("save-content-entity");
    const id = crypto.randomUUID();
    const submitted = logic.saveNote({ id });
    await save.reached;
    const read = app.holdNext(OWN_NOTES);
    logic.receiveInputs(changeInputs({ forceLoadRequestKey: 1 }));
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
    save.release();
    await submitted;
    expect(await savedIds(server, app)).toContain(id);
  },
);

it("shows the cached own notes of the next page while its shared source loads", async () => {
  const { logic, globalLogic, holdNext, changeInputs, ...app } =
    await setupNotesList();
  await logic.initialize();
  const next = await seedOwnNote(app);
  await globalLogic.loadNotesForContentId(next.page, true, null);
  const read = holdNext(OWN_NOTES);
  logic.receiveInputs(
    changeInputs({
      contentEntityId: next.page,
      sourceContext: { sharedResourceId: crypto.randomUUID() },
    }),
  );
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
  const {
    logic,
    cloud,
    globalLogic,
    changeInputs,
    openNewNote,
    newNoteEditor,
  } = setup;
  // The second account shares the page with the reader.
  const { rows } = await setup.sql.query<{ id: string }>(
    `with resource as (
       insert into public.shared_resources
         (owner_user_id, resource_type, resource_id, external_id, access_mode)
       values ($1, 'library_entry', $2, $3, 'granted') returning id
     )
     insert into public.shared_resource_grants(shared_resource_id, grantee_user_id, role)
     select id, $4, 'writer' from resource returning shared_resource_id as id`,
    [setup.secondUser.id, setup.page, setup.externalId, setup.firstUser.id],
  );
  const shared = rows[0].id;
  cloud.setMockResponse(SOURCES, { sources: [buildSharedSource(shared)] });
  await logic.initialize();
  await logic.refreshSharedNoteSourcesForCurrentContent();
  await logic.selectSharedNoteSource(shared);
  openNewNote();
  const server = watchCloudCalls(setup);
  const save = server.holdRequest("save-content-entity");
  const id = crypto.randomUUID();
  const submitted = logic.saveNote({ id });
  expect(await save.reached).toMatchObject({ sharedResourceId: shared });
  newNoteEditor.calls.length = 0;
  const finishSave = async () => {
    save.release();
    const savedId = await submitted;
    expect(await savedIds(server, setup)).toContain(id);
    return savedId;
  };
  const openPage = (externalId: string) => {
    const next = buildSavedPage(crypto.randomUUID(), externalId);
    globalLogic.addContentEntitiesToCache([next]);
    logic.receiveInputs(changeInputs({ contentEntityId: next.id }));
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
