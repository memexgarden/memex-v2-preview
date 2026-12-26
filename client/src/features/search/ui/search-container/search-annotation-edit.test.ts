import { expect, it, onTestFinished } from "vitest";
import {
  holdCloudCalls,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SearchAnnotationResultLogic } from "./search-annotation-result-logic";
import { setupSearchApp } from "./test-search-app";

const text = (value: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
});

/** The card of an own note, with a real global Logic and database. */
async function openNoteCard(annotationId?: string) {
  const app = await setupSearchApp();
  const { globalLogic, bgModules, storage, firstUser } = app;
  const { note, page } = await seedOwnNote(app);
  globalLogic.addContentEntitiesToCache(
    await storage.pageInteractions.getContentEntitiesByIds([note, page], {
      user_id: firstUser.id,
    }),
  );
  const card = new SearchAnnotationResultLogic({
    globalLogic,
    bgModules,
    initialInputs: {
      annotationId: annotationId ?? note,
      replyParentContentEntityId: page,
      editorId: "editor",
      globalState: globalLogic.state,
    } as never,
  });
  onTestFinished(() => card.cleanup());
  await card.initialize();
  const saves = holdCloudCalls<{ data: { content: unknown } }>(
    app.cloud,
    "save-content-entity",
  );
  return { ...app, card, saves };
}

it("reports an edit of a missing note one time and shows it on the card", async () => {
  const { card, reportsOf } = await openNoteCard(crypto.randomUUID());

  await card.saveEditedAnnotation(text("New text"));

  expect(card.state.saveAnnotationError).toBe("Annotation not found in cache");
  await expect
    .poll(() => reportsOf("annotation"))
    .toEqual(["search-results:save-annotation"]);
}, 30_000);

it("shows and reports a failed save one time, through the global save", async () => {
  const { card, saves, reportsOf, shownErrors } = await openNoteCard();

  const finished = card.saveEditedAnnotation(text("New text"));
  (await saves.next()).reply.reject(new Error("Server unavailable"));
  await finished;

  await expect
    .poll(() => reportsOf("save"))
    .toEqual(["global-ui-state:note-save"]);
  expect(shownErrors).toMatchObject([
    { message: expect.stringContaining("There was an issue saving your note") },
  ]);
}, 30_000);

it("does not send a waiting edit with the next account", async () => {
  const app = await openNoteCard();
  const { card, globalLogic, bgModules, saves } = app;

  const edits = [
    card.saveEditedAnnotation(text("First")),
    card.saveEditedAnnotation(text("Second")),
  ];
  const { reply } = await saves.next();
  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  reply.reject(new Error("Server unavailable"));
  await Promise.all(edits);

  expect(saves.calls).toHaveLength(1);
  const drafts = await bgModules.globalUI.getUnsavedAnnotationSaves();
  expect(drafts).toMatchObject({
    entries: [{ noteEntity: { user_id: app.firstUser.id } }],
  });
  expect(card.state.saveAnnotationError).toBeNull();
}, 30_000);
