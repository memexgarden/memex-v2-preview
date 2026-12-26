import { expect, it } from "vitest";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupNotesList } from "./test-notes-list-app";

type NotesApp = Awaited<ReturnType<typeof setupNotesList>>;

const signInSecondUser = async (app: NotesApp) => {
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
};

it("does not delete a note that the next account confirms", async () => {
  const app = await setupNotesList();
  await app.logic.initialize();
  app.logic.plugins.confirmation.mountDialog();
  const requests = holdCloudCalls(app.cloud, "delete-content-entity");
  const deletion = app.logic.deleteNote(app.note);
  await expect
    .poll(() => app.logic.plugins.confirmation.state.request)
    .not.toBeNull();

  await signInSecondUser(app);
  app.logic.plugins.confirmation.confirm();
  await deletion;

  expect(requests.calls).toEqual([]);
});

/** A note of the first user that the server refused, with its retry running. */
async function setupRetry() {
  const app = await setupNotesList();
  await app.logic.initialize();
  app.openNewNote();
  app.newNoteEditor.editor.getEditorJSONState = () => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Text" }] }],
  });
  app.cloud.setMockResponse("save-content-entity", async () => {
    throw new Error("Server unavailable");
  });
  const id = await app.logic.saveNote({});
  if (!id) throw new Error("The note was not saved locally");
  const requests = holdCloudCalls(app.cloud, "save-content-entity");
  const retry = app.logic.retryUnsavedNotes([id]);
  const { reply } = await requests.next();
  return { ...app, id, retry, reply };
}

it("shows a failed note retry to the account that started it", async () => {
  const app = await setupRetry();

  app.reply.reject(new Error("Server unavailable"));
  await app.retry;

  expect(app.logic.state).toMatchObject({
    unsavedNotesRetryState: "error",
    unsavedNotesRetryError: "Some notes could not be saved.",
  });
});

it("shows no failed note retry to the next account", async () => {
  const app = await setupRetry();

  await signInSecondUser(app);
  app.reply.reject(new Error("Server unavailable"));
  await app.retry;

  expect(app.logic.state).toMatchObject({
    unsavedNotesRetryError: null,
    succeededUnsavedNoteRetryIds: {},
  });
});
