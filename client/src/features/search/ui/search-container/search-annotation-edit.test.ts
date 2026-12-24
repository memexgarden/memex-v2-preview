import { expect, it, onTestFinished, vi } from "vitest";
import { seedOwnNote } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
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
  return { ...app, card };
}

it("reports an edit of a missing note one time and shows it on the card", async () => {
  const { card, reportsOf } = await openNoteCard(crypto.randomUUID());

  await card.saveEditedAnnotation(text("New text"));

  expect(card.state.saveAnnotationError).toContain("Annotation not found");
  await expect
    .poll(() => reportsOf("annotation"))
    .toEqual(["search-results:save-annotation"]);
}, 30_000);

it("leaves the report of a failed save to the global save", async () => {
  const { card, globalLogic, reportsOf } = await openNoteCard();
  vi.spyOn(globalLogic, "saveNoteToPage").mockRejectedValue(
    new Error("Server unavailable"),
  );

  await card.saveEditedAnnotation(text("New text"));

  expect(card.state.saveAnnotationError).toContain("Server unavailable");
  expect(reportsOf("save-annotation")).toEqual([]);
}, 30_000);

it("saves an edit for the account that made it when an earlier save is open", async () => {
  const app = await openNoteCard();
  const { card, globalLogic } = app;
  const first = Promise.withResolvers<never>();
  const owners: unknown[] = [];
  vi.spyOn(globalLogic, "saveNoteToPage").mockImplementation(() => {
    owners.push(globalLogic.state.user?.id);
    return first.promise;
  });

  const saves = [
    card.saveEditedAnnotation(text("First")),
    card.saveEditedAnnotation(text("Second")),
  ];
  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  first.reject(new Error("Server unavailable"));
  await Promise.all(saves);

  expect(owners).toEqual([app.firstUser.id, app.firstUser.id]);
  expect(card.state.saveAnnotationError).toBeNull();
}, 30_000);
