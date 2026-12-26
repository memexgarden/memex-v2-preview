import { expect, it, vi } from "vitest";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import { createServerStorage } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { createEmbedPdfDeleteSelectionCommand } from "./embedpdf-delete-selection-command";
import {
  createAnnotationScope,
  createRegistry,
  DOCUMENT_ID,
  highlightAnnotation,
  note,
  PDF_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";
import { setupHighlightWrites } from "./test-fixtures/highlight-write-app";

/**
 * The real app with a selected highlight that two own notes and a note of the
 * second user hold.
 */
async function setup() {
  const app = await setupHighlightWrites();
  const { firstUser, globalLogic, id, secondUser, sql } = app;
  const { pageInteractions } = createServerStorage();
  const saveNote = (userId: string, entity: AnnotationEntity) =>
    pageInteractions.saveAnnotationWithRelationships({
      userId,
      annotationId: entity.id,
      annotationMetadata: { content: entity.content },
      newSelectors: [],
      relatedContentIds: [],
      tag_ids: [],
      isUpdate: true,
    });
  app.saves.stop();
  app.deletes.stop();
  const storeNote = async (userId: string, text?: string) => {
    const entity = note({
      id: crypto.randomUUID(),
      referencedIds: [id],
      userId,
      text,
    });
    await saveNote(userId, entity);
    return entity;
  };
  const notes = {
    onlyHighlight: await storeNote(firstUser.id),
    withText: await storeNote(firstUser.id, "Read this again"),
    ofSecondUser: await storeNote(secondUser.id),
  };
  globalLogic.addContentEntitiesToCache(Object.values(notes));

  const answer = Promise.withResolvers<boolean>();
  const confirmAction = vi.fn(() => answer.promise);
  const command = createEmbedPdfDeleteSelectionCommand({
    confirmAction,
    context: app.context,
    registry: createRegistry({
      annotation: {
        forDocument: () =>
          createAnnotationScope([highlightAnnotation({ id })], [id]).scope,
      },
    }),
  });
  command.action?.({ documentId: DOCUMENT_ID } as never);
  await vi.waitFor(() => expect(confirmAction).toHaveBeenCalledOnce());
  return {
    ...app,
    notes,
    answer,
    signInOtherAccount: async () => {
      await app.signInOtherAccount();
      // The next account reads the same PDF with the same highlight.
      await app.storeSelector(textSelector({ id }), secondUser.id);
      globalLogic.addContentEntitiesToCache([textSelector({ id })]);
    },
    storedNotes: async () => {
      const { rows } = await sql.query<{
        id: string;
        owner: string;
        content: unknown;
      }>(
        "select c.id, u.user_id as owner, c.metadata->'content' as content from public.user_content_entities u join public.content_entities c on c.id = u.content_id where c.id = any($1) order by u.user_id, c.id",
        [Object.values(notes).map((entity) => entity.id)],
      );
      return rows;
    },
  };
}

it("removes the highlight from the own notes after the question", async () => {
  const { answer, firstUser, notes, storedNotes } = await setup();
  answer.resolve(true);

  await expect
    .poll(async () =>
      (await storedNotes()).filter(({ owner }) => owner === firstUser.id),
    )
    .toEqual([
      {
        id: notes.withText.id,
        owner: firstUser.id,
        content: {
          type: "doc",
          content: expect.not.arrayContaining([
            notes.withText.content.content![0],
          ]),
        },
      },
    ]);
  expect((await storedNotes()).map((row) => row.id)).toContain(
    notes.ofSecondUser.id,
  );
}, 30_000);

it("keeps the notes when another account signs in during the question", async () => {
  const app = await setup();
  const { answer, globalLogic, id, messages, notes, storedNotes } = app;
  const before = await storedNotes();
  await app.signInOtherAccount();
  answer.resolve(true);
  // The command gets the answer.
  await new Promise((resolve) => setTimeout(resolve));
  // This save starts later and goes the same way as the saves of the first one.
  const { content } = note({
    id: notes.ofSecondUser.id,
    referencedIds: [id],
    text: "My own text",
  });
  await globalLogic.saveNoteToPage(
    content,
    PDF_ID,
    notes.ofSecondUser.id,
    true,
  );

  expect(await storedNotes()).toEqual(
    before.map((row) =>
      row.id === notes.ofSecondUser.id ? { ...row, content } : row,
    ),
  );
  expect(messages).toEqual([]);
}, 30_000);

it("reports a highlight that it cannot remove from a note", async () => {
  const { answer, capturedErrors, globalLogic, id, messages } = await setup();
  globalLogic.removeViewerSelectorFromCache(id);
  answer.resolve(true);

  await expect.poll(() => messages).toHaveLength(1);
  expect(messages[0]).toContain("Failed to remove PDF highlight");
  expect(capturedErrors).toHaveLength(1);
}, 30_000);
