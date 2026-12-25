import { expect, it } from "vitest";
import { createOutbox } from "@/features/page-interactions/logic/test-save-outbox";
import {
  buildSavedPage,
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

const buildNote = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

it("shows the kept edit when the server has the text of the first save", async () => {
  const { localArea, localEntry } = createOutbox();
  const app = await setupSharedReadApp({ localArea });
  const { cloud, first, firstUser, globalLogic, second, secondUser, sql } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  const saves = holdCloudCalls(cloud, "save-content-entity");
  const save = (text: string) =>
    globalLogic.saveNoteToPage(buildNote(text), page, note, true);
  const firstSave = save("First text");
  const { reply } = await saves.next();
  const waitingEdit = save("Second text");

  await app.switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  await sql.query(
    "update public.content_entities set metadata = $2 where id = $1",
    [note, JSON.stringify({ content: buildNote("First text") })],
  );
  reply.resolve({ entities: [] });
  await Promise.all([firstSave, waitingEdit]);
  expect(await localEntry("memex-unsaved-annotation-saves-v1")).toContain(
    "Second text",
  );
  await app.switchTo(first);
  globalLogic.acceptAuthenticatedUser(firstUser);
  await globalLogic.loadNotesForContentId(page, true);

  const keptEdit = {
    localSaveFailed: true,
    content: {
      content: expect.arrayContaining(buildNote("Second text").content),
    },
  };
  const { state } = globalLogic;
  expect(state.notesLoadStateByContentEntityId[page]).toBe("success");
  expect(state.contentEntities[note]).toMatchObject(keptEdit);
  expect(saves.calls).toHaveLength(1);

  // The app reads a note again when it hears that the note changed.
  await globalLogic.refreshContentEntities([note]);
  await expect
    .poll(() => globalLogic.state.contentEntities[note])
    .toMatchObject(keptEdit);
});
