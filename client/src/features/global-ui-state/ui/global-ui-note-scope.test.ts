import { expect, it } from "vitest";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  buildSavedPage,
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
  runOnTestServer,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const empty: ContentReferences = { contentEntities: [], tagEntities: [] };
const withNote = (id = crypto.randomUUID()): ContentReferences => ({
  ...empty,
  rootReferenceIds: [id],
});

/** A signed-out reader whose public link reads wait for the test. */
async function setupPublicPage() {
  const app = await setupSharedReadApp({ signedOut: true });
  const page: string = crypto.randomUUID();
  const reads = holdCloudCalls<{ publicToken?: string }>(
    app.cloud,
    "get-references-for-content-id",
  );
  const noteIds = () => getNoteIds(app.globalLogic, page);
  return { ...app, page, token: crypto.randomUUID(), reads, noteIds };
}

/** The first user with one own note. Public link reads find no notes. */
async function setupOwnPage() {
  const app = await setupSharedReadApp();
  const { note, page } = await seedOwnNote(app);
  app.cloud.setMockResponse("get-references-for-content-id", empty);
  const noteIds = () => getNoteIds(app.globalLogic, page);
  return { ...app, note, page, noteIds };
}

function getNoteIds(
  { state }: Awaited<ReturnType<typeof setupSharedReadApp>>["globalLogic"],
  page: string,
) {
  return state.referencesByContentEntityId[page]?.contentEntityIds.map(
    (reference) => reference.id,
  );
}

it("lets both viewers await one public cache fill", async () => {
  const { globalLogic, page, token, reads } = await setupPublicPage();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  const second = globalLogic.loadNotesForContentId(page, true, token);
  (await reads.next()).reply.resolve(withNote());
  expect(await second).toBe(await first);
  expect(reads.calls).toHaveLength(1);
});

it("replaces a public token without publishing late references", async () => {
  const { globalLogic, page, token, reads, noteIds } = await setupPublicPage();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  const late = await reads.next();
  const second = globalLogic.loadNotesForContentId(
    page,
    false,
    crypto.randomUUID(),
  );
  (await reads.next(1)).reply.resolve(empty);
  await second;
  expect(globalLogic.state.notesLoadStateByContentEntityId[page]).toBe(
    "success",
  );
  late.reply.resolve(withNote());
  await first;
  expect(noteIds()).toEqual([]);
});

it("does not publish a signed-out read into a signed-in account", async () => {
  const { globalLogic, page, token, reads, noteIds, firstUser } =
    await setupPublicPage();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  const read = await reads.next();
  globalLogic.acceptAuthenticatedUser(firstUser);
  read.reply.resolve(withNote());
  await first;
  expect(noteIds()).toBeUndefined();
});

it("removes completed references before another token reads the page", async () => {
  const { globalLogic, page, token, reads, noteIds } = await setupPublicPage();
  const first = globalLogic.loadNotesForContentId(page, true, token);
  (await reads.next()).reply.resolve(withNote());
  await first;
  expect(noteIds()).toHaveLength(1);
  const second = globalLogic.loadNotesForContentId(
    page,
    false,
    crypto.randomUUID(),
  );
  expect(noteIds() ?? []).toEqual([]);
  (await reads.next(1)).reply.resolve(empty);
  await second;
  expect(noteIds()).toEqual([]);
});

it("keeps independent results when two resources share a public page", async () => {
  const { globalLogic, page, token, reads } = await setupPublicPage();
  const resources = [crypto.randomUUID(), crypto.randomUUID()];
  const loads = resources.map((resource) =>
    globalLogic.loadNotesForContentId(page, true, token, resource),
  );
  (await reads.next(0)).reply.resolve(empty);
  (await reads.next(1)).reply.resolve(empty);
  await Promise.all(loads);
  for (const resource of resources) {
    expect(
      globalLogic.state.notesLoadStateByContentEntityId[
        `shared:${resource}:${page}`
      ],
    ).toBe("success");
  }
});

it("keeps a linked public note when a refresh reads the whole page", async () => {
  const { globalLogic, page, token, reads, noteIds } = await setupPublicPage();
  const linked = crypto.randomUUID();
  const first = globalLogic.loadNotesForContentId(
    page,
    true,
    token,
    undefined,
    linked,
  );
  (await reads.next()).reply.resolve(withNote(linked));
  await first;
  const refresh = globalLogic.loadNotesForContentId(page, true, token);
  expect(noteIds()).toEqual([linked]);
  (await reads.next(1)).reply.resolve(withNote(linked));
  await refresh;
});

it("keeps a signed-in reader's notes when a background refresh uses the public link", async () => {
  const { globalLogic, page, note, noteIds } = await setupOwnPage();
  await globalLogic.loadNotesForContentId(page, true, null);
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  expect(noteIds()).toEqual([note]);
});

it("finishes a signed-in read while a background refresh uses the public link", async () => {
  const { globalLogic, page, note, noteIds, holdNext } = await setupOwnPage();
  const own = holdNext("get_current_user_page_annotations_grouped");
  const reader = globalLogic.loadNotesForContentId(page, true, null);
  await own.reached;
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  own.release();
  expect((await reader)?.contentEntities.map((entity) => entity.id)).toContain(
    note,
  );
  expect(noteIds()).toEqual([note]);
});

it("finishes a signed-in read when the viewer learns the public link of the page", async () => {
  const { globalLogic, page, note, noteIds, holdNext } = await setupOwnPage();
  const own = holdNext("get_current_user_page_annotations_grouped");
  const reader = globalLogic.loadNotesForContentId(page, true, null);
  await own.reached;
  globalLogic.activateViewerContent(page, { publicToken: crypto.randomUUID() });
  await globalLogic.loadNotesForContentId(page, true, null);
  own.release();
  await reader;
  expect(noteIds()).toEqual([note]);
  expect(globalLogic.state.notesLoadStateByContentEntityId[page]).toBe(
    "success",
  );
});

it("discards a signed-in read of the cached public link after the link changes", async () => {
  const { globalLogic, cloud, page, noteIds } = await setupOwnPage();
  const reads = holdCloudCalls(cloud, "get-references-for-content-id");
  globalLogic.activateViewerContent(page, { publicToken: crypto.randomUUID() });
  const reader = globalLogic.loadNotesForContentId(page, true);
  const { reply } = await reads.next();
  globalLogic.activateViewerContent(page, { publicToken: crypto.randomUUID() });
  reply.resolve(withNote());
  await reader;
  expect(noteIds()).toBeUndefined();
});

it("keeps a submitted note when the reader opens another public link", async () => {
  const app = await setupOwnPage();
  const { globalLogic, note, page, noteIds } = app;
  globalLogic.addContentEntitiesToCache([buildSavedPage(page)]);
  const server = watchCloudCalls(app);
  const save = server.holdRequest("save-content-entity");
  await globalLogic.loadNotesForContentId(page, true, null);
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  const id = crypto.randomUUID();
  const submitted = globalLogic.saveNoteToPage(
    { type: "doc", content: [{ type: "paragraph" }] },
    page,
    id,
  );
  await save.reached;
  expect(noteIds()?.toSorted()).toEqual([id, note].toSorted());
  await globalLogic.loadNotesForContentId(page, true, crypto.randomUUID());
  expect(noteIds()).toEqual([id]);
  save.release();
  await submitted;
  expect(noteIds()).toEqual([id]);
  const stored = await server.saved(app.first.user.id);
  expect(stored.map((entity) => entity.id)).toContain(id);
});
