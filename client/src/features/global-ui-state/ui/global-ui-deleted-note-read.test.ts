import { expect, it } from "vitest";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  buildSavedPage,
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

async function setup() {
  const app = await setupSharedReadApp();
  const { globalLogic } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  await globalLogic.loadNotesForContentId(page);
  const shownNotes = () =>
    globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds.map(
      ({ id }) => id,
    );
  expect(shownNotes()).toEqual([note]);
  return { ...app, ...watchCloudCalls(app), note, page, shownNotes };
}

it("keeps a deleted note away when an older read of the notes ends", async () => {
  const app = await setup();
  const { globalLogic, note, page } = app;
  const read = app.holdNext("get_current_user_page_annotations_grouped");
  const reading = globalLogic.loadNotesForContentId(page, true);
  await read.reached;

  await globalLogic.deleteAnnotation(note);
  read.release();
  await reading;

  expect(app.shownNotes()).toEqual([]);
  expect(globalLogic.state.contentEntities).not.toHaveProperty(note);
  expect(await app.savedTypes(app.first.user.id)).toEqual(["web"]);
});

it("shows the note of a refused delete again in the next read", async () => {
  const app = await setup();
  const { globalLogic, note, page } = app;
  const deletion = app.holdRequest("delete-content-entity");

  const deleting = globalLogic.deleteAnnotation(note);
  const { fail } = await deletion;
  expect(app.shownNotes()).toEqual([]);
  await globalLogic.loadNotesForContentId(page, true);
  expect(app.shownNotes()).toEqual([]);
  fail(new Error("offline"));
  await deleting;
  await globalLogic.loadNotesForContentId(page, true);

  expect(app.shownNotes()).toEqual([note]);
  expect(await app.savedTypes(app.first.user.id)).toEqual([
    "annotation",
    "web",
  ]);
});

it("shows a deleted note that another device brought back", async () => {
  const app = await setup();
  const { globalLogic, note, page, sql } = app;
  const userId = app.first.user.id;
  await globalLogic.deleteAnnotation(note);
  expect(await app.savedTypes(userId)).toEqual(["web"]);

  await sql.query(
    "insert into public.content_entities(id,user_id,type,metadata) values ($1,$2,'annotation',$3) on conflict (id) do nothing",
    [note, userId, JSON.stringify({ content: { type: "doc", content: [] } })],
  );
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
    [userId, note],
  );
  await sql.query(
    "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2) on conflict do nothing",
    [note, page],
  );
  await globalLogic.loadNotesForContentId(page, true);

  expect(app.shownNotes()).toEqual([note]);
});
