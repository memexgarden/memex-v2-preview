import { expect, it } from "vitest";
import { keyDown, primaryModifier } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

const READ = "get_current_user_page_annotations_grouped";

async function setup() {
  const app = await setupTooltipApp();
  const { globalLogic } = app;
  const { noteId, selectorId } = await app.highlight("Selected words");
  const page = globalLogic.state.currentContentEntity!;
  const readNotes = () => globalLogic.loadNotesForContentId(page, true);
  return {
    ...app,
    noteId,
    selectorId,
    readNotes,
    deleteHighlight: async () => {
      await app.tooltip.handleHighlightClick({ contentId: selectorId });
      await app.tooltip.deleteHighlight();
    },
    undoHighlight: async () => {
      keyDown("z", primaryModifier());
      app.tooltip.executeImmediateDelete();
      await expect.poll(app.storedIds).not.toContain(noteId);
      await expect
        .poll(() => globalLogic.state.contentEntities)
        .not.toHaveProperty(noteId);
    },
    /** The app forgets the content of the account and opens the page again. */
    signInAgain: async () => {
      const pageEntity = globalLogic.state.contentEntities[page];
      globalLogic.acceptAuthenticatedUser(app.secondUser);
      globalLogic.acceptAuthenticatedUser(app.firstUser);
      expect(globalLogic.state.contentEntities).toEqual({});
      globalLogic.addContentEntitiesToCache([pageEntity]);
      globalLogic.activateViewerContent(page, { readyForStorageOps: true });
    },
    /** The same passage gives the same selector and a new note. */
    highlightAgain: async () => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("p")!);
      await app.tooltip.createHighlight({ range });
      const rows = await app.storedHighlights();
      expect(rows.map(({ type }) => type)).toEqual(["annotation", "selector"]);
      expect(rows[1].id).toBe(selectorId);
      return rows[0].id;
    },
    /** A read whose answer already has the highlight. Returns its end. */
    startOlderRead: async () => {
      const read = app.holdNext(READ);
      const reading = readNotes();
      await read.reached;
      return async () => {
        read.release();
        await reading;
      };
    },
    highlightsOf: (id: string) =>
      globalLogic.state.referencesByContentEntityId[id]?.contentEntityIds.map(
        (reference) => reference.id,
      ) ?? [],
    shownNotes: () =>
      globalLogic.state.referencesByContentEntityId[page]?.contentEntityIds.map(
        ({ id }) => id,
      ) ?? [],
  };
}

it("keeps a deleted highlight away when an older read of the notes ends", async () => {
  const app = await setup();
  const endRead = await app.startOlderRead();
  await app.deleteHighlight();
  await endRead();

  expect(await app.storedIds()).toEqual([]);
  expect(app.shownNotes()).not.toContain(app.noteId);
  const { contentEntities } = app.globalLogic.state;
  expect(contentEntities).not.toHaveProperty(app.noteId);
  expect(contentEntities).not.toHaveProperty(app.selectorId);
}, 30_000);

it("keeps an undone highlight and its note away when an older read ends", async () => {
  const app = await setup();
  const endRead = await app.startOlderRead();
  await app.undoHighlight();
  await endRead();

  expect(app.shownNotes()).not.toContain(app.noteId);
  const { contentEntities } = app.globalLogic.state;
  expect(contentEntities).not.toHaveProperty(app.noteId);
  expect(contentEntities).not.toHaveProperty(app.selectorId);
}, 30_000);

it("does not read an undone highlight again after the page opens anew", async () => {
  const app = await setup();
  const reopen = async () => {
    await app.signInAgain();
    await app.readNotes();
    return Object.keys(app.globalLogic.state.contentEntities);
  };
  expect(await reopen()).toContain(app.selectorId);

  await app.undoHighlight();

  expect(await reopen()).not.toContain(app.selectorId);
}, 30_000);

it.each(["deleteHighlight", "undoHighlight"] as const)(
  "shows a highlight that is made again after %s in later reads",
  async (remove) => {
    const app = await setup();
    await app[remove]();
    const noteId = await app.highlightAgain();
    await app.readNotes();
    expect(app.shownNotes()).toEqual([noteId]);
    expect(app.highlightsOf(noteId)).toContain(app.selectorId);

    await app.signInAgain();
    expect(app.shownNotes()).toEqual([]);
    await app.readNotes();

    expect(app.shownNotes()).toEqual([noteId]);
    expect(app.highlightsOf(noteId)).toContain(app.selectorId);
    expect(app.globalLogic.state.contentEntities).toHaveProperty(
      app.selectorId,
    );
  },
  30_000,
);

it("keeps a highlight that is made again when the older read reaches the server late", async () => {
  const app = await setup();
  const reads = app.holdRequests("POST", [READ]);
  const reading = app.readNotes();
  await expect.poll(() => reads.length).toBeGreaterThan(0);
  await app.deleteHighlight();
  const noteId = await app.highlightAgain();
  for (const read of reads) read.release();
  await reading;

  expect(app.shownNotes()).toEqual([noteId]);
  expect(app.highlightsOf(noteId)).toContain(app.selectorId);
}, 30_000);
