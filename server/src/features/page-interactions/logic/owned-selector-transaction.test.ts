import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  addNote,
  addNoteWithSharedHighlights,
  addPage,
  backend,
  createPages,
  owner,
  reader,
  useDeleteBackend,
} from "../../core/tests/test-page-interactions-backend";

useDeleteBackend(createTestBackend);

async function readSource(id: string) {
  const { rows } = await backend.db.query<{
    metadata: Record<string, unknown>;
    links: string[];
  }>(
    `select metadata,
            array(select coalesce(relationship_type::text, 'legacy') || ':' || target_id
                    from public.content_entities_relationships
                   where source_id = $1 order by 1) as links
       from public.content_entities where id = $1`,
    [id],
  );
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

it("moves and then clears only the page link of an owned highlight", async () => {
  const { ownHighlight, page } = await addNoteWithSharedHighlights();
  const destination = await addPage();
  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'reference')`,
    [ownHighlight, page],
  );
  const pages = createPages({ user: owner });
  await backend.db.query(
    "update public.content_entities set external_id = $1 where id = $2",
    [ownHighlight, ownHighlight],
  );
  const before = await readSource(ownHighlight);
  const move = await owner.client.rpc("update_owned_selector", {
    p_selector_id: ownHighlight,
    p_metadata: { color: 2 },
    p_move: true,
    p_target_id: destination,
  });
  expect(move.error).toBeNull();
  const metadata = { ...before.metadata, color: 2 };
  expect(await readSource(ownHighlight)).toEqual({
    metadata,
    links: [`reference:${page}`, `selector:${destination}`],
  });

  const moved = await pages.getSelectorsByEntityIds([page], owner.id);
  expect(moved[page]?.[ownHighlight]).toBeUndefined();
  const current = await pages.getSelectorsByEntityIds([destination], owner.id);
  expect(current[destination]?.[ownHighlight]?.target_id).toBe(destination);
  expect(
    await pages.getGlobalSelectorsForExternalId(ownHighlight, owner.id),
  ).toMatchObject([{ id: ownHighlight, target_id: destination }]);

  const clear = await owner.client.rpc("update_owned_selector", {
    p_selector_id: ownHighlight,
    p_metadata: {},
    p_move: true,
  });
  expect(clear.error).toBeNull();
  expect(await readSource(ownHighlight)).toEqual({
    metadata,
    links: [`reference:${page}`],
  });
  const cleared = await pages.getSelectorsByEntityIds(
    [page, destination],
    owner.id,
  );
  expect(cleared[page]?.[ownHighlight]).toBeUndefined();
  expect(cleared[destination]?.[ownHighlight]).toBeUndefined();
  expect(
    await pages.getGlobalSelectorsForExternalId(ownHighlight, owner.id),
  ).toEqual([]);
});

it.each([
  ["text_selector", "selector"],
  ["text_chunk", "chunks"],
])(
  "moves and clears an untyped legacy %s anchor",
  async (kind, relationship) => {
    const { ownHighlight, page } = await addNoteWithSharedHighlights();
    const destination = await addPage();
    await backend.db.query(
      `update public.content_entities set external_id = id::text,
      metadata = jsonb_set(metadata, '{selector_type}', to_jsonb($2::text))
      where id = $1`,
      [ownHighlight, kind],
    );
    const restoreLegacyLink = () =>
      backend.db.query(
        "update public.content_entities_relationships set relationship_type = null where source_id = $1",
        [ownHighlight],
      );
    await restoreLegacyLink();
    const pages = createPages({ user: owner });
    const original = await pages.getSelectorsByEntityIds([page], owner.id);
    expect(original[page]?.[ownHighlight]?.target_id).toBe(page);
    expect(
      await pages.getGlobalSelectorsForExternalId(ownHighlight, owner.id),
    ).toMatchObject([{ id: ownHighlight, target_id: page }]);

    const edit = { p_selector_id: ownHighlight, p_move: true, p_metadata: {} };
    const move = await owner.client.rpc("update_owned_selector", {
      ...edit,
      p_target_id: destination,
    });
    expect(move.error).toBeNull();
    expect((await readSource(ownHighlight)).links).toEqual([
      `${relationship}:${destination}`,
    ]);
    await restoreLegacyLink();
    const clear = await owner.client.rpc("update_owned_selector", edit);
    expect(clear.error).toBeNull();
    expect((await readSource(ownHighlight)).links).toEqual([]);
  },
);

it("rolls back the edit when the new target is private to another user", async () => {
  const { ownHighlight, page } = await addNoteWithSharedHighlights();
  const privateNote = await addNote({ user: reader, references: [] });
  const before = await readSource(ownHighlight);
  expect(before.links).toEqual([`selector:${page}`]);
  const { error } = await owner.client.rpc("update_owned_selector", {
    p_selector_id: ownHighlight,
    p_metadata: { color: 2 },
    p_move: true,
    p_target_id: privateNote,
  });
  expect(error).toMatchObject({
    code: "42501",
    message: "Target content is not accessible",
  });
  expect(await readSource(ownHighlight)).toEqual(before);
});

it.each(["shared highlight", "owned note"])(
  "refuses the %s as the source without changing it",
  async (source) => {
    const { readersHighlight, readersNote } =
      await addNoteWithSharedHighlights();
    const id = source === "shared highlight" ? readersHighlight : readersNote;
    const before = await readSource(id);
    expect(before.links.length).toBeGreaterThan(0);
    const { error } = await reader.client.rpc("update_owned_selector", {
      p_selector_id: id,
      p_metadata: { color: 2 },
      p_move: true,
    });
    expect(error).toMatchObject({
      code: "42501",
      message: "Highlight is not accessible",
    });
    expect(await readSource(id)).toEqual(before);
  },
);

it("runs with the caller's rights and grants execution only to authenticated clients", async () => {
  const { rows } = await backend.db.query(
    `select prosecdef as definer,
            has_function_privilege('authenticated', oid, 'execute') as authenticated,
            has_function_privilege('anon', oid, 'execute') as anon,
            has_function_privilege('service_role', oid, 'execute') as service
       from pg_proc
      where oid = 'public.update_owned_selector(uuid,jsonb,boolean,uuid)'::regprocedure`,
  );
  expect(rows).toEqual([
    { definer: false, authenticated: true, anon: false, service: false },
  ]);
});

it.each(["move", "clear"])(
  "rejects a %s when the previous links are invisible",
  async (action) => {
    const { ownHighlight, page } = await addNoteWithSharedHighlights();
    const destination = await addPage();
    await backend.db.query(
      "delete from public.user_content_entities where user_id = $1 and content_id = any($2::uuid[])",
      [owner.id, [ownHighlight, page]],
    );
    const before = await readSource(ownHighlight);
    expect(before.links).toEqual([`selector:${page}`]);
    const visible = await owner.client
      .from("content_entities_relationships")
      .select("id")
      .eq("source_id", ownHighlight);
    expect(visible.error).toBeNull();
    expect(visible.data).toEqual([]);

    const { error } = await owner.client.rpc("update_owned_selector", {
      p_selector_id: ownHighlight,
      p_move: true,
      p_metadata: { color: 2 },
      ...(action === "move" ? { p_target_id: destination } : {}),
    });
    expect(error?.code).toBe("42501");
    expect(await readSource(ownHighlight)).toEqual(before);
  },
);
