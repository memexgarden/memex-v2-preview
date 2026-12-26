import { expect, it } from "vitest";
import {
  BLUE,
  COLOR_IDS,
  GREEN,
  setupHighlightWrites,
} from "./test-fixtures/highlight-write-app";

type App = Awaited<ReturnType<typeof setupHighlightWrites>>;

/** Everyone who highlighted the passage reads this row. */
async function readPassage({ sql, id }: App) {
  const { rows } = await sql.query<{ metadata: Record<string, unknown> }>(
    "select metadata from public.content_entities where id = $1",
    [id],
  );
  expect(rows).toHaveLength(1);
  return rows[0].metadata;
}

/** The reader chooses green on another device. This app still shows yellow. */
async function chooseGreenElsewhere({ sql, id, firstUser }: App) {
  await sql.query(
    "update public.user_content_entities set highlight_color = $1 where user_id = $2 and content_id = $3",
    [COLOR_IDS.green, firstUser.id, id],
  );
}

it.each([
  { change: { color: BLUE }, color: COLOR_IDS.blue },
  { change: { textMarkupStyle: "underline" as const }, color: COLOR_IDS.green },
  {
    change: { color: BLUE, textMarkupStyle: "underline" as const },
    color: COLOR_IDS.blue,
  },
])(
  "stores only the reader's own color of a text highlight for $change",
  async ({ change, color }) => {
    const app = await setupHighlightWrites();
    const passage = await readPassage(app);
    expect(passage).toMatchObject({ position: { pdfMarkupType: "highlight" } });
    await chooseGreenElsewhere(app);

    expect(await app.changeAppearance(change)).toBe("saved");

    expect(await app.storedColor()).toBe(color);
    expect(await readPassage(app)).toEqual(passage);
  },
  30_000,
);

it("keeps the shared passage and a newer color when a text highlight is saved again", async () => {
  const app = await setupHighlightWrites();
  const passage = await readPassage(app);
  await chooseGreenElsewhere(app);

  await app.saveAnnotation(app.moved());

  expect(await app.storedColor()).toBe(COLOR_IDS.green);
  expect(await readPassage(app)).toEqual(passage);
}, 30_000);

it("stores a new color together with the save of a text highlight", async () => {
  const app = await setupHighlightWrites();
  const passage = await readPassage(app);

  await app.saveAnnotation(app.moved(), { color: GREEN });

  expect(await app.storedColor()).toBe(COLOR_IDS.green);
  expect(await readPassage(app)).toEqual(passage);
}, 30_000);
