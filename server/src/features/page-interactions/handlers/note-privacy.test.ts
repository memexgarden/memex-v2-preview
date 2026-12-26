/**
 * Backend entry: `set-annotation-private`, `patch-content-entity-metadata`
 * and a later `save-content-entity` of the same note. The save replaces the stored privacy, so a client must
 * change the privacy of an older queued save before it sends that save.
 */
import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const id = randomUUID();
  const call = async (name: string, body: unknown) => {
    const result = await backend.callFunction(name, { as: owner, body });
    expect(result.status, JSON.stringify(result.body).slice(0, 300)).toBe(200);
  };
  return {
    save: (text: string, isPrivate: boolean) =>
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
          ...(isPrivate && { private: true }),
        },
      }),
    setPrivate: (isPrivate: boolean) =>
      call("set-annotation-private", { annotationId: id, isPrivate }),
    patchAs: async (caller: "owner" | "stranger", patch: object) => {
      const { status } = await backend.callFunction(
        "patch-content-entity-metadata",
        {
          as: caller === "owner" ? owner : await backend.createUser(),
          body: { contentEntityId: id, patch },
        },
      );
      return status;
    },
    stored: async () => {
      const { rows } = await backend.db.query(
        `select metadata->>'text' as text,
                coalesce((metadata->>'private')::boolean, false) as private
           from public.content_entities where id = $1`,
        [id],
      );
      return rows;
    },
  };
}

it.each([
  { change: "private", isPrivate: true },
  { change: "public", isPrivate: false },
])(
  "keeps a note $change after an older save with that privacy",
  async ({ isPrivate }) => {
    const note = await setup();
    await note.save("First text", !isPrivate);
    await note.setPrivate(isPrivate);
    expect(await note.stored()).toEqual([
      { text: "First text", private: isPrivate },
    ]);
    await note.save("Queued text", isPrivate);
    expect(await note.stored()).toEqual([
      { text: "Queued text", private: isPrivate },
    ]);
  },
);

it("makes a private note public when a save has no privacy", async () => {
  const note = await setup();
  await note.save("First text", false);
  await note.setPrivate(true);
  await note.save("Queued text", false);
  expect(await note.stored()).toEqual([
    { text: "Queued text", private: false },
  ]);
});

it("changes the privacy in the metadata only for the owner of the note", async () => {
  const note = await setup();
  await note.save("First text", false);
  expect(await note.patchAs("stranger", { private: true })).toBe(500);
  expect(await note.stored()).toEqual([{ text: "First text", private: false }]);
  expect(await note.patchAs("owner", { private: true })).toBe(200);
  expect(await note.stored()).toEqual([{ text: "First text", private: true }]);
});
