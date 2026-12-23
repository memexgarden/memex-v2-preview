// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import {
  buildEditor,
  CONTENT_ID,
  setupNotesListLogicTest,
} from "./test-notes-list-logic";

const content = { type: "doc", content: [] };

/** A notes list on a saved page. The new note is in the active editor. */
async function setup() {
  const page = {
    ...buildPageEntity(CONTENT_ID),
    unsaved: false,
  } as ContentEntity;
  const test = await setupNotesListLogicTest({
    globalState: { contentEntities: { [CONTENT_ID]: page } },
  });
  const active = buildEditor({ id: DEFAULT_NOTES_EDITOR_ID, content });
  test.globalLogic.getActiveEditor.mockReturnValue(active.editor);
  test.editors[DEFAULT_NOTES_EDITOR_ID] = active.editor;
  return { ...test, active };
}

it("saves a new note when its editor closes during the ID request", async () => {
  const id = Promise.withResolvers<string>();
  const { logic, globalLogic, active, editors } = await setup();
  globalLogic.generateContentId.mockReturnValue(id.promise);

  const saving = logic.saveNote({});
  globalLogic.getActiveEditor.mockReturnValue(null);
  delete editors[DEFAULT_NOTES_EDITOR_ID];
  id.resolve("new-note-1");

  await expect(saving).resolves.toBe("new-note-1");
  expect(globalLogic.saveNoteToPage.mock.calls).toEqual([
    [content, CONTENT_ID, "new-note-1", false, undefined],
  ]);
  expect(active.calls).toEqual([]);
});

it("does not save the note in an account that signs in during the ID request", async () => {
  const id = Promise.withResolvers<string>();
  const test = await setup();
  const { logic, globalLogic, globalState, active } = test;
  globalState.user = { id: "user-a" };
  globalLogic.generateContentId.mockReturnValue(id.promise);

  const saving = logic.saveNote({});
  globalState.user = { id: "user-b" };
  id.resolve("new-note-1");

  await expect(saving).resolves.toBeUndefined();
  expect(globalLogic.saveNoteToPage).not.toHaveBeenCalled();
  expect(active.calls).toEqual([]);
  expect(test.captureErrors).toHaveBeenCalledTimes(1);
  expect(test.showMessage.mock.calls).toEqual([
    [
      {
        type: "showError",
        errorCategory: "red",
        message: "Error saving note: Your account changed.",
      },
    ],
  ]);
});

it("saves the text that the reader adds during the ID request", async () => {
  const id = Promise.withResolvers<string>();
  const { logic, globalLogic, active } = await setup();
  globalLogic.generateContentId.mockReturnValue(id.promise);
  const longer = { type: "doc", content: [{ type: "paragraph" }] };

  const saving = logic.saveNote({});
  active.editor.getEditorJSONState = () => longer;
  id.resolve("new-note-1");

  await saving;
  expect(globalLogic.saveNoteToPage.mock.calls[0]?.[0]).toEqual(longer);
  expect(active.calls).toEqual(["clearContent", "focus"]);
});
