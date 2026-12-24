/**
 * Backend entry: `delete-content-entity` of a note, then a
 * `save-content-entity` of the same note that arrives late. A client can send
 * that save before the delete: a receipt answers before the server writes.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";

// The notes quote a real paper. The recording names its source file.
const { expected } = JSON.parse(
  readFileSync(
    new URL(
      "../testing/pdf-fixtures/2406.00693v2/recording.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const abstract: string = expected.contentEntities[0].metadata.abstract;
const [firstText, lateText] = abstract.split(/(?<=\.) /);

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
  await note.save(firstText);
  expect(await note.stored()).toEqual([{ text: firstText, in_library: true }]);
  await note.delete();
  expect(await note.stored()).toEqual([]);
});

// Product fault: save_annotation_with_relationships always inserts, and no row
// records the delete. The next two tests hold the wrong result, so that only
// this fault passes them. When a save refuses a deleted note, expect no row.
it("creates a deleted note again when an older save arrives late", async () => {
  const note = await createNote();
  await note.save(firstText);
  await note.delete();
  await note.save(lateText);
  expect(await note.stored()).toEqual([{ text: lateText, in_library: true }]);
});

it("creates a deleted note when its first save arrives late", async () => {
  const note = await createNote();
  await note.delete();
  await note.save(firstText);
  expect(await note.stored()).toEqual([{ text: firstText, in_library: true }]);
});
