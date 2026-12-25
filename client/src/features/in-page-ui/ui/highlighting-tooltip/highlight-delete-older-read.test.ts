import { expect, it } from "vitest";
import { keyDown, primaryModifier } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

/** A stored highlight and a read of the page notes that already has it. */
async function setup() {
  const app = await setupTooltipApp();
  const { globalLogic } = app;
  const { noteId, selectorId } = await app.highlight("Selected words");
  const page = globalLogic.state.currentContentEntity!;
  const read = app.holdNext("get_current_user_page_annotations_grouped");
  const reading = globalLogic.loadNotesForContentId(page, true);
  await read.reached;
  return {
    ...app,
    noteId,
    selectorId,
    endRead: async () => {
      read.release();
      await reading;
    },
    shownNotes: () =>
      globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds.map(
        ({ id }) => id,
      ) ?? [],
  };
}

it("keeps a deleted highlight away when an older read of the notes ends", async () => {
  const app = await setup();
  await app.tooltip.handleHighlightClick({ contentId: app.selectorId });
  await app.tooltip.deleteHighlight();
  await app.endRead();

  expect(await app.storedIds()).toEqual([]);
  expect(app.shownNotes()).not.toContain(app.noteId);
  const { contentEntities } = app.globalLogic.state;
  expect(contentEntities).not.toHaveProperty(app.noteId);
  expect(contentEntities).not.toHaveProperty(app.selectorId);
}, 30_000);

it("keeps the note of an undone highlight away when an older read ends", async () => {
  const app = await setup();
  keyDown("z", primaryModifier());
  await app.tooltip.cleanup();
  await expect.poll(app.storedIds).not.toContain(app.noteId);
  await app.endRead();

  expect(app.shownNotes()).not.toContain(app.noteId);
  expect(app.globalLogic.state.contentEntities).not.toHaveProperty(app.noteId);
}, 30_000);
