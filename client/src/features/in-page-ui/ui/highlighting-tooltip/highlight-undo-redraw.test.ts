import { expect, it } from "vitest";
import { keyDown, primaryModifier } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

async function setup() {
  const app = await setupTooltipApp();
  const { highlightAnchoring } = app.globalLogic.plugins;
  const { noteId, selectorId } = await app.highlight("Selected words");
  return {
    ...app,
    noteId,
    isDrawn: () => highlightAnchoring.state.renderedHighlights.has(selectorId),
    /** What a new read of the notes does, or a change of the visible notes. */
    redraw: () => highlightAnchoring.rerenderHighlightsForCurrentState(),
    undo: async (undoneNoteId: string) => {
      keyDown("z", primaryModifier());
      app.tooltip.executeImmediateDelete();
      await expect
        .poll(() => app.globalLogic.state.contentEntities)
        .not.toHaveProperty(undoneNoteId);
    },
    /** The same passage gives the same highlight and a new note. */
    highlightAgain: async () => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("p")!);
      await app.tooltip.createHighlight({ range });
      const notes = (await app.storedHighlights()).filter(
        ({ type }) => type === "annotation",
      );
      return notes.find(({ id }) => id !== noteId)!.id;
    },
  };
}

it("keeps an undone highlight away when the page draws its highlights again", async () => {
  const app = await setup();
  await app.redraw();
  expect(app.isDrawn()).toBe(true);

  await app.undo(app.noteId);
  expect(app.isDrawn()).toBe(false);
  await app.redraw();

  expect(app.isDrawn()).toBe(false);
}, 30_000);

it("draws an undone highlight again when another note has it", async () => {
  const app = await setup();
  const secondNote = await app.highlightAgain();

  await app.undo(secondNote);
  await app.redraw();

  expect(app.isDrawn()).toBe(true);
  expect(await app.storedIds()).toContain(app.noteId);
}, 30_000);
