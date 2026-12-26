/**
 * Backend entry: `save-content-entity` with a highlight that has a page, a
 * source or references. The rows and links come from the real database.
 */
import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";

const PAGE_URL = "https://en.wikipedia.org/wiki/Sourdough";
const QUOTE = "Sourdough is a type of bread that uses the fermentation";

async function startAccount() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const addPage = async () => {
    const id = randomUUID();
    await backend.db.query(
      `insert into public.content_entities (id, type, external_id, metadata)
       values ($1, 'web', $2, '{}')`,
      [id, `${PAGE_URL}#${id}`],
    );
    return id;
  };
  const addToLibrary = async (contentEntityId: string) => {
    const added = await backend.callFunction("save-user-library-entry", {
      as: owner,
      body: { contentEntityId },
    });
    expect(added.status).toBe(200);
  };
  const save = (body: object) =>
    backend.callFunction("save-content-entity", {
      as: owner,
      body,
    });
  const linksOf = async (sourceId: string) =>
    (
      await backend.db.query(
        `select target_id, relationship_type
           from public.content_entities_relationships
          where source_id = $1 order by target_id`,
        [sourceId],
      )
    ).rows;
  return { backend, owner, addPage, addToLibrary, save, linksOf };
}

const highlight = (fields: object = {}) => ({
  id: randomUUID(),
  type: "selector",
  selector_type: "text_selector",
  external_id: PAGE_URL,
  quote: QUOTE,
  ...fields,
});

it("links a highlight to its page and keeps the user's colour", async () => {
  const { backend, owner, addPage, addToLibrary, save, linksOf } =
    await startAccount();
  const pageId = await addPage();
  await addToLibrary(pageId);
  const data = highlight({ target_id: pageId, color: 2 });

  expect((await save({ data })).status).toBe(200);

  expect(await linksOf(data.id)).toEqual([
    { target_id: pageId, relationship_type: "selector" },
  ]);
  const { rows } = await backend.db.query(
    `select highlight_color from public.user_content_entities
      where user_id = $1 and content_id = $2`,
    [owner.id, data.id],
  );
  expect(rows).toEqual([{ highlight_color: 2 }]);
});

it("links a highlight to a page outside the library, but not to a missing page", async () => {
  const { addPage, save, linksOf } = await startAccount();
  const pageId = await addPage();
  const data = highlight({ target_id: pageId });
  expect((await save({ data })).status).toBe(200);
  expect(await linksOf(data.id)).toEqual([
    { target_id: pageId, relationship_type: "selector" },
  ]);

  const lost = highlight({ target_id: randomUUID() });
  expect((await save({ data: lost })).status).toBe(403);
  expect(await linksOf(lost.id)).toEqual([]);
});

it("links the save to its source and to its references", async () => {
  const { addPage, addToLibrary, save, linksOf } = await startAccount();
  const [sourceId, referenceId, unlinkedId] = await Promise.all([
    addPage(),
    addPage(),
    addPage(),
  ]);
  await addToLibrary(sourceId);
  const data = highlight();
  const saved = await save({
    data,
    sourceContentId: sourceId,
    unsavedReferences: [
      { clientReferenceId: referenceId, relationship_type: "reference" },
      { clientReferenceId: unlinkedId },
    ],
  });
  expect(saved.status).toBe(200);
  expect(await linksOf(sourceId)).toEqual([
    { target_id: data.id, relationship_type: null },
  ]);
  expect(await linksOf(referenceId)).toEqual([
    { target_id: data.id, relationship_type: "reference" },
  ]);
  expect(await linksOf(unlinkedId)).toEqual([]);

  const failed = await save({
    data: highlight(),
    sourceContentId: referenceId,
  });
  expect(failed.status).toBe(500);
  expect(await linksOf(referenceId)).toHaveLength(1);
});
