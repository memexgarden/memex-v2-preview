import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  addNote,
  addPage,
  createPages,
  noteText,
  owner,
  quote,
  useDeleteBackend,
} from "../../core/tests/test-page-interactions-backend";

useDeleteBackend(createTestBackend);

async function addScreenshot() {
  const page = await addPage();
  const nextPage = await addPage();
  const id = randomUUID();
  const metadata = {
    selector_type: "video_screenshot" as const,
    image_id: randomUUID(),
    start_time: 12,
    color: 1,
    text: quote,
  };
  await addNote({
    user: owner,
    highlights: [{ id, metadata }],
    pageId: page,
    references: [],
  });
  const selector = {
    ...metadata,
    id,
    type: "selector" as const,
    target_id: page,
    created_at: Date.now(),
    updated_at: Date.now(),
  };
  const readPages = async () => {
    const { data, error } = await owner.client
      .from("content_entities_relationships")
      .select("target_id")
      .eq("source_id", id)
      .eq("relationship_type", "selector");
    expect(error).toBeNull();
    return data!.map((row) => row.target_id).sort();
  };

  const readMetadata = async () => {
    const { data, error } = await owner.client
      .from("content_entities")
      .select("metadata")
      .eq("id", id)
      .single();
    expect(error).toBeNull();
    return data!.metadata;
  };
  return { selector, nextPage, readPages, readMetadata };
}

it("keeps the destination, concurrent colour and newer description when a move is replayed", async () => {
  const { selector, nextPage, readPages, readMetadata } = await addScreenshot();

  // An earlier client could stop between adding the new link and removing the old one.
  const { error } = await owner.client
    .from("content_entities_relationships")
    .insert({
      source_id: selector.id,
      target_id: nextPage,
      relationship_type: "selector",
    });
  expect(error).toBeNull();
  expect(await readPages()).toEqual([selector.target_id, nextPage].sort());

  const move = () =>
    createPages({ user: owner }).updateSelector({
      userId: owner.id,
      selector: { ...selector, target_id: nextPage },
      changedFields: ["target_id"],
    });
  await createPages().patchContentEntityMetadata({
    contentEntityId: selector.id,
    patch: { text: noteText },
  });
  expect(await readMetadata()).toMatchObject({ text: noteText, color: 1 });

  await Promise.all([
    move(),
    createPages({ user: owner }).updateSelector({
      userId: owner.id,
      selector: { ...selector, color: 2 },
      changedFields: ["color"],
    }),
  ]);
  expect(await readPages()).toEqual([nextPage]);
  expect(await readMetadata()).toMatchObject({ text: noteText, color: 2 });

  // A client that missed the response submits the same move again.
  await move();
  expect(await readPages()).toEqual([nextPage]);
  expect(await readMetadata()).toMatchObject({ text: noteText, color: 2 });
});

it("keeps a newer description when a legacy colour edit includes stale text", async () => {
  const { selector, readMetadata } = await addScreenshot();
  await createPages().patchContentEntityMetadata({
    contentEntityId: selector.id,
    patch: { text: noteText },
  });
  expect(await readMetadata()).toMatchObject({ text: noteText });
  await createPages({ user: owner }).updateSelector({
    userId: owner.id,
    selector: { ...selector, color: 2 },
  });
  expect(await readMetadata()).toMatchObject({ text: noteText, color: 2 });
});

it("changes the description alone when the user edits the text", async () => {
  const { selector, nextPage, readMetadata, readPages } = await addScreenshot();
  await createPages({ user: owner }).updateSelector({
    userId: owner.id,
    selector: { ...selector, target_id: nextPage, color: 2, text: noteText },
    changedFields: ["text"],
  });
  expect(await readMetadata()).toMatchObject({ text: noteText, color: 1 });
  expect(await readPages()).toEqual([selector.target_id]);
});
