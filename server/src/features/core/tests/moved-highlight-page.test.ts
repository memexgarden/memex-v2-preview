/**
 * The page that each reader of the isolated backend gives for a highlight that
 * moved, while the highlight also has a reference to its first page.
 */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { createTestBackend } from "./api";
import { getFirstRelationshipTarget } from "../../search/storage/content-entity-indexing-storage";
import {
  addNote,
  addPage,
  backend,
  createDb,
  createPages,
  owner,
  quote,
  useDeleteBackend,
} from "./test-page-interactions-backend";

useDeleteBackend(createTestBackend);

async function addHighlight(selectorType: string) {
  const [page, id] = [await addPage(), randomUUID()];
  const note = await addNote({
    user: owner,
    highlights: [{ id, metadata: { selector_type: selectorType, quote } }],
    pageId: page,
    references: [],
  });
  return { id, note, page };
}

async function moveTo(highlight: string, page?: string) {
  const { error } = await owner.client.rpc("update_owned_selector", {
    p_selector_id: highlight,
    p_metadata: {},
    p_move: true,
    p_target_id: page,
  });
  expect(error).toBeNull();
}

async function readLinks(highlight: string) {
  const { rows } = await backend.db.query<{ link: string }>(
    `select coalesce(relationship_type::text, 'legacy') || ':' || target_id as link
       from public.content_entities_relationships
      where source_id = $1 order by 1`,
    [highlight],
  );
  return rows.map(({ link }) => link);
}

type Payload = { id?: string; target_id?: string; target_entity?: unknown };

const readers: Record<
  string,
  (highlight: string, pages: string[]) => Promise<unknown>
> = {
  "an item": (highlight) => readPayload("get_content_entities", highlight),
  "a search result": (highlight) =>
    readPayload("get_content_entities_search_hydration", highlight),
  "a linked card": async (highlight) => {
    const { data, error } = await owner.client.rpc(
      "memex_build_lightweight_content_entity_payload",
      { p_user_id: owner.id, p_content_entity_id: highlight },
    );
    expect(error).toBeNull();
    return (data as Payload).target_id;
  },
  "a chat": async (highlight, pages) => {
    const thread = randomUUID();
    const chats = new AIChatStorage({ storage: owner.client });
    await chats.persistThreadState({
      userId: owner.id,
      threadId: thread,
      metadata: { title: quote! },
      expectedRevision: 0,
      createdAt: new Date().toISOString(),
      idempotencyKey: randomUUID(),
    });
    await chats.upsertRelationships(
      [highlight, ...pages].map((target_id) => ({
        source_id: thread,
        target_id,
        relationship_type: "reference" as const,
      })),
    );
    const { data, error } = await owner.client.rpc(
      "get_accessible_chat_thread_with_references",
      { p_thread_id: thread },
    );
    expect(error).toBeNull();
    return findTarget(data, highlight);
  },
  "the search index": async (highlight) =>
    (await Effect.runPromise(
      getFirstRelationshipTarget(createDb(), highlight),
    )) ?? undefined,
};

function findTarget(rows: { payload: unknown }[] | null, highlight: string) {
  const payloads = (rows ?? []).map(({ payload }) => payload as Payload);
  const found = payloads.filter(({ id }) => id === highlight);
  expect(found).toHaveLength(1);
  return found[0]!.target_id;
}

async function readPayload(
  name: "get_content_entities" | "get_content_entities_search_hydration",
  highlight: string,
) {
  const { data, error } = await owner.client.rpc(name, {
    p_user_id: owner.id,
    p_entity_ids: [highlight],
    p_include_selectors: true,
  });
  expect(error).toBeNull();
  return findTarget(data, highlight);
}

it.each(Object.keys(readers))(
  "%s gives the new page of a moved highlight, and none after a clear",
  async (name) => {
    const read = readers[name]!;
    const { id, page } = await addHighlight("text_selector");
    const destination = await addPage();
    await backend.db.query(
      `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
       values ($1, $2, 'reference')`,
      [id, page],
    );
    expect(await read(id, [page, destination])).toBe(page);

    await moveTo(id, destination);
    expect(await read(id, [page, destination])).toBe(destination);

    await moveTo(id);
    expect(await readLinks(id)).toEqual([`reference:${page}`]);
    expect(await read(id, [page, destination])).toBeUndefined();
  },
);

it("loads a description that a note saved with its page", async () => {
  const { id, page } = await addHighlight("description");
  // The save of a note gives a description the link type of a highlight.
  expect(await readLinks(id)).toEqual([`selector:${page}`]);
  const pages = createPages({ user: owner });
  const stored = await pages.getSelectorsByEntityIds([page], owner.id);
  expect(stored[page]?.[id]?.target_id).toBe(page);
});

it.each(["move", "clear"])(
  "a %s removes the old page of a description that a note saved",
  async (action) => {
    const { id } = await addHighlight("description");
    const destination = action === "move" ? await addPage() : undefined;
    await moveTo(id, destination);
    expect(await readLinks(id)).toEqual(
      destination ? [`selector:${destination}`] : [],
    );
  },
);

it("the library card of the note shows the page of its description after a move", async () => {
  const { id, note, page } = await addHighlight("description");
  const readCard = async () => {
    const { data, error } = await createDb().rpc(
      "memex_library_browse_references",
      { p_user_id: owner.id, p_page_ids: [note], p_include_notes: true },
    );
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    const payloads = data![0]!.referenced_entity_payloads as Payload[];
    return payloads.find((payload) => payload.id === id)?.target_id;
  };
  expect(await readCard()).toBe(page);

  // A retry sends the same page again.
  await moveTo(id, page);
  expect(await readCard()).toBe(page);

  const destination = await addPage();
  await moveTo(id, destination);
  expect(await readCard()).toBe(destination);

  await moveTo(id);
  expect(await readCard()).toBeUndefined();
  await moveTo(id, page);
  expect(await readCard()).toBe(page);

  // An older page link has no type.
  await backend.db.query(
    "update public.content_entities_relationships set relationship_type = null where source_id = $1",
    [id],
  );
  await moveTo(id, destination);
  expect(await readCard()).toBe(destination);
});

it.each(["description", "summary"])(
  "a moved %s chunk of a page keeps the link type of a chunk",
  async (kind) => {
    const { id } = await addHighlight(kind);
    await backend.db.query(
      "update public.content_entities_relationships set relationship_type = 'chunks' where source_id = $1",
      [id],
    );
    const destination = await addPage();
    await moveTo(id, destination);
    expect(await readLinks(id)).toEqual([`chunks:${destination}`]);
  },
);

it("a summary that is cleared and set again keeps the link type of a chunk", async () => {
  const { id, page } = await addHighlight("summary");
  await moveTo(id);
  await moveTo(id, page);
  expect(await readLinks(id)).toEqual([`chunks:${page}`]);
});

it.each(["move", "clear"])(
  "a %s without another edit advances the change time and keeps the content",
  async (action) => {
    const { id } = await addHighlight("text_selector");
    const destination = action === "move" ? await addPage() : undefined;
    const read = async () => {
      const { rows } = await backend.db.query<{
        metadata: unknown;
        updated_at: Date;
      }>(
        "select metadata, updated_at from public.content_entities where id = $1",
        [id],
      );
      return rows[0]!;
    };
    const before = await read();

    await moveTo(id, destination);

    const after = await read();
    expect(after.updated_at.getTime()).toBeGreaterThan(
      before.updated_at.getTime(),
    );
    expect(after.metadata).toEqual(before.metadata);
  },
);
