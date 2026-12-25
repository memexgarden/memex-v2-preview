import { expect, it } from "vitest";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import { setupNotesList } from "./test-notes-list-app";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

runOnTestServer();

const textOf = (content: unknown) =>
  JSON.stringify(content).match(/"text":"([^"]*)"/)?.[1];

/** The reader has a new note open. */
async function setup() {
  const app = await setupNotesList();
  const { note, globalLogic, newNoteEditor } = app;
  const { saved } = watchCloudCalls(app);
  const messages: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event);
  });
  await app.logic.initialize();
  app.openNewNote();
  const type = (text: string) => {
    newNoteEditor.editor.getEditorJSONState = () => ({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
  };
  type("Thinking is not linear");
  return {
    ...app,
    messages,
    type,
    /** The new notes of both accounts, as the database has them. */
    storedNotes: async () => {
      const notes = [];
      for (const { user } of [app.first, app.second])
        for (const { id, type, metadata } of await saved(user.id))
          if (type === "annotation" && id !== note)
            notes.push({
              id,
              user_id: user.id,
              text: textOf(metadata.content),
            });
      return notes;
    },
  };
}

it("stores a new note when the list closes directly after the save", async () => {
  const { logic, globalLogic, first, storedNotes } = await setup();

  const saving = logic.saveNote({});
  globalLogic.registerEditor(DEFAULT_NOTES_EDITOR_ID, null);
  await logic.cleanup();
  const id = await saving;

  expect(id).toEqual(expect.any(String));
  expect(await storedNotes()).toEqual([
    { id, user_id: first.user.id, text: "Thinking is not linear" },
  ]);
  expect(globalLogic.state.contentEntities[id!]).toMatchObject({
    type: "annotation",
    unsaved: false,
  });
});

it("stores the text that the reader adds while the save starts", async () => {
  const { logic, first, storedNotes, type, newNoteEditor } = await setup();

  const saving = logic.saveNote({});
  type("Thinking is not linear, it is associative");
  const id = await saving;

  expect(await storedNotes()).toEqual([
    {
      id,
      user_id: first.user.id,
      text: "Thinking is not linear, it is associative",
    },
  ]);
  expect(newNoteEditor.calls).toEqual(["clearContent", "focus"]);
});

it("stores no note in an account that signs in while the save starts", async () => {
  const app = await setup();
  await app.switchTo(app.second);

  const saving = app.logic.saveNote({});
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);

  await expect(saving).resolves.toBeUndefined();
  expect(await app.storedNotes()).toEqual([]);
  expect(app.newNoteEditor.calls).toEqual([]);
  expect(app.messages).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message:
        "Error saving note: Your account changed. Check which account is signed in, then try again.",
    },
  ]);
  expect(app.capturedErrors).toHaveLength(1);
});

it("reports the account change once when the list also closes", async () => {
  const app = await setup();
  await app.switchTo(app.second);

  const saving = app.logic.saveNote({});
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  await app.logic.cleanup();

  await expect(saving).resolves.toBeUndefined();
  expect(await app.storedNotes()).toEqual([]);
  expect(app.messages).toHaveLength(1);
  expect(app.capturedErrors).toHaveLength(1);
});
