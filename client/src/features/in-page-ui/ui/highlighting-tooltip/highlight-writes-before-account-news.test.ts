import { expect, it } from "vitest";
import { setupTooltipApp } from "./test-tooltip-app";

/**
 * A highlight that both accounts have in their library. The page still shows
 * the first account after the second one signed in.
 */
async function setup() {
  const app = await setupTooltipApp();
  const { globalLogic, second, sql } = app;
  const { noteId, selectorId } = await app.highlight("Selected words");
  const page = globalLogic.state.currentContentEntity!;
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2),($1,$3),($1,$4)",
    [second.user.id, page, noteId, selectorId],
  );
  const readLibraries = async () => {
    const { rows } = await sql.query(
      "select user_id, content_id, highlight_color from public.user_content_entities where user_id in ($1,$2) order by user_id, content_id",
      [app.first.user.id, second.user.id],
    );
    return rows;
  };
  const before = await readLibraries();
  await app.switchTo(second);
  expect(globalLogic.state.user?.id).toBe(app.first.user.id);
  return { ...app, noteId, selectorId, before, readLibraries };
}

type TestApp = Awaited<ReturnType<typeof setup>>;

it.each<[string, (app: TestApp) => Promise<unknown>]>([
  [
    "the delete of a clicked highlight",
    async ({ tooltip, selectorId }) => {
      await tooltip.handleHighlightClick({ contentId: selectorId });
      await tooltip.deleteHighlight();
    },
  ],
  [
    "the color of a clicked highlight",
    async ({ tooltip, selectorId }) => {
      await tooltip.handleHighlightClick({ contentId: selectorId });
      await tooltip.selectColor(2);
    },
  ],
  [
    "the delete of a note",
    ({ globalLogic, noteId }) => globalLogic.deleteAnnotation(noteId),
  ],
  [
    "the privacy of a note",
    ({ globalLogic, noteId }) => globalLogic.setNotePrivate(noteId, true),
  ],
  [
    "the delete of the page",
    async ({ globalLogic }) => {
      globalLogic.stageCurrentPageDelete();
      await globalLogic.confirmPageDelete();
    },
  ],
])(
  "changes nothing in the next account with %s",
  async (_name, write) => {
    const app = await setup();

    await Promise.allSettled([write(app)]);

    expect(await app.readLibraries()).toEqual(app.before);
    await expect.poll(() => app.capturedErrors.length).toBeGreaterThan(0);
  },
  30_000,
);
