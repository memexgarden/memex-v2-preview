import { expect, it } from "vitest";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import { setupNotesList } from "./test-notes-list-app";

const textOf = (content: unknown) =>
  JSON.stringify(content).match(/"text":"([^"]*)"/)?.[1];

/** The reader has a new note open. The server double stores what it gets. */
async function setup() {
  const app = await setupNotesList();
  const { cloud, sql, note, globalLogic, newNoteEditor } = app;
  cloud.setMockResponse(
    "save-content-entity",
    async ({ data }: { data: { id: string; content: JSONContent } }) => {
      const session = await app.services.auth.getCurrentUser();
      await sql.query(
        "insert into public.content_entities(id,user_id,type,metadata) values ($1,$2,'annotation',$3)",
        [data.id, session?.uid, JSON.stringify({ content: data.content })],
      );
      return { entities: [] };
    },
  );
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
    storedNotes: async () => {
      const { rows } = await sql.query<{
        id: string;
        user_id: string;
        metadata: { content: unknown };
      }>(
        "select id, user_id, metadata from public.content_entities where type = 'annotation' and id <> $1 and user_id = any($2)",
        [note, [app.first.user.id, app.second.user.id]],
      );
      return rows.map(({ id, user_id, metadata }) => ({
        id,
        user_id,
        text: textOf(metadata.content),
      }));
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
      message: "Error saving note: Your account changed.",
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
