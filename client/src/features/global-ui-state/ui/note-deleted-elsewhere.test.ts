import { expect, it } from "vitest";
import { serveContentSaves } from "./test-fixtures/content-save-server";
import {
  buildSavedPage,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

/** The first user saves a new note on a page that the second user can read. */
async function setupNewNote() {
  const app = await setupSharedReadApp();
  const { globalLogic, sql, firstUser, secondUser } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  serveContentSaves(app);
  // A page that several users saved has no owner.
  await sql.query(
    "update public.content_entities set user_id = null where id = $1",
    [page],
  );
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.shared_resources(owner_user_id,resource_type,resource_id,external_id,access_mode) values ($1,'library_entry',$2,$3,'granted') returning id",
    [firstUser.id, page, externalId],
  );
  await sql.query(
    "insert into public.shared_resource_grants(shared_resource_id,grantee_user_id) values ($1,$2)",
    [rows[0].id, secondUser.id],
  );
  const savedPage = buildSavedPage(page, externalId);
  globalLogic.addContentEntitiesToCache([savedPage]);
  const newNote: string = crypto.randomUUID();
  await globalLogic.saveNoteToPage(
    {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "A new note" }] },
      ],
    },
    page,
    newNote,
  );
  // The double of the save function stores no relationships.
  await sql.query(
    "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2)",
    [newNote, page],
  );
  return {
    ...app,
    savedPage,
    note,
    newNote,
    async readNoteIds() {
      await globalLogic.loadNotesForContentId(page, true);
      return globalLogic.state.referencesByContentEntityId[
        page
      ]?.contentEntityIds
        .map(({ id }) => id)
        .toSorted();
    },
    deleteElsewhere: () =>
      sql.query("delete from public.content_entities where id = $1", [newNote]),
  };
}

it("drops a new own note that was deleted elsewhere", async () => {
  const { note, newNote, readNoteIds, deleteElsewhere } = await setupNewNote();
  expect(await readNoteIds()).toEqual([note, newNote].toSorted());

  await deleteElsewhere();

  expect(await readNoteIds()).toEqual([note]);
}, 60_000);

it("drops a shared note that the previous account saved on this page and deleted elsewhere", async () => {
  const app = await setupNewNote();
  const { globalLogic, note, newNote, readNoteIds, deleteElsewhere } = app;
  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  globalLogic.addContentEntitiesToCache([app.savedPage]);
  expect(await readNoteIds()).toEqual([note, newNote].toSorted());

  await deleteElsewhere();

  expect(await readNoteIds()).toEqual([note]);
}, 60_000);
