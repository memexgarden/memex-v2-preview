import { expect, it } from "vitest";
import { createOutbox } from "@/features/page-interactions/logic/test-save-outbox";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  buildSavedPage,
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const buildNote = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

it("shows the kept edit when the server has the text of the first save", async () => {
  const { localArea, localEntry } = createOutbox();
  const app = await setupSharedReadApp({ localArea });
  const { first, firstUser, globalLogic, second, secondUser } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  const saves = watchCloudCalls(app).holdEach("save-content-entity");
  const save = (text: string) =>
    globalLogic.saveNoteToPage(buildNote(text), page, note, true);
  const firstSave = save("First text");
  const { release } = await saves.next();
  const waitingEdit = save("Second text");

  await app.switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  release();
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
  expect(saves.requests).toHaveLength(1);

  // The app reads a note again when it hears that the note changed.
  await globalLogic.refreshContentEntities([note]);
  await expect
    .poll(() => globalLogic.state.contentEntities[note])
    .toMatchObject(keptEdit);
});
