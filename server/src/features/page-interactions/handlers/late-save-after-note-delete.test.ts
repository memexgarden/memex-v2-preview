/**
 * Backend entry: `delete-content-entity` of a note, then a
 * `save-content-entity` of the same note that arrives late. A client can send
 * that save before the delete: a receipt answers before the server writes.
 */
import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";

async function createNote() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const id = randomUUID();
  const call = async (name: string, body: unknown) => {
    const result = await backend.callFunction(name, { as: owner, body });
    expect(result.status, JSON.stringify(result.body).slice(0, 300)).toBe(200);
  };
  return {
    save: (text: string) =>
      call("save-content-entity", {
        data: {
          id,
          type: "annotation",
          text,
          content: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text }] }],
          },
          tag_ids: [],
        },
      }),
    delete: () =>
      call("delete-content-entity", { kind: "annotation", annotationId: id }),
    stored: async () => {
      const { rows } = await backend.db.query(
        `select e.metadata->>'text' as text, u.id is not null as in_library
           from public.content_entities e
           left join public.user_content_entities u on u.content_id = e.id
          where e.id = $1`,
        [id],
      );
      return rows;
    },
  };
}

it("removes a note from the database and the library", async () => {
  const note = await createNote();
  await note.save("First text");
  expect(await note.stored()).toEqual([
    { text: "First text", in_library: true },
  ]);
  await note.delete();
  expect(await note.stored()).toEqual([]);
});

// Product fault: save_annotation_with_relationships always inserts, and no row
// records the delete. Change these to `it` when the save refuses a deleted note.
it.fails("keeps a note deleted when an older save arrives late", async () => {
  const note = await createNote();
  await note.save("First text");
  await note.delete();
  await note.save("Late text");
  expect(await note.stored()).toEqual([]);
});

it.fails("keeps a note deleted when its first save arrives late", async () => {
  const note = await createNote();
  await note.delete();
  await note.save("First text");
  expect(await note.stored()).toEqual([]);
});
