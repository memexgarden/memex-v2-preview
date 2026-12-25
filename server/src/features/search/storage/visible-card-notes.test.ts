/**
 * Which notes a card may tell a person about: `get_search_result_note_presence`
 * and `memex_library_browse_references`. A wrong "yes" for the private note of
 * somebody else is a leak.
 */
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { describe, expect, onTestFinished, test } from "vitest";
import { createTestBackend, type TestUser } from "../../core/tests/api";

type Relation = "reference" | "reply" | "selector" | null;
type ShareTarget = { page: string } | { pageAddress: string } | "view";

async function setup() {
  const backend = await createTestBackend();
  const ownerless: string[] = [];
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = any($1::uuid[])",
      [ownerless],
    );
    await backend.close();
  }, 60_000);
  const { db, serviceClient } = backend;
  const user = () => backend.createUser({ initialize: false });

  const insert = async (sql: string, values: unknown[]) =>
    (await db.query<{ id: string }>(`${sql} returning id`, values)).rows[0]!.id;
  const entity = async (
    type: string,
    owner: TestUser | null,
    address: string | null,
    metadata: object = {},
  ) => {
    const id = await insert(
      `insert into public.content_entities (type, user_id, external_id, metadata)
       values ($1, $2, $3, $4)`,
      [type, owner?.id ?? null, address, metadata],
    );
    if (!owner) ownerless.push(id);
    return id;
  };
  const link = (source: string, target: string, relation: Relation) =>
    insert(
      `insert into public.content_entities_relationships
         (source_id, target_id, relationship_type) values ($1, $2, $3)`,
      [source, target, relation],
    );
  const page = (owner: TestUser | null, address = randomUUID() as string) =>
    entity("web", owner, address);
  const note = async (
    author: TestUser,
    target: string | null,
    options: { relation?: Relation; isPrivate?: boolean } = {},
  ) => {
    const { relation = "reference", isPrivate = false } = options;
    const id = await entity("annotation", author, null, { private: isPrivate });
    if (target) await link(id, target, relation);
    return id;
  };

  const share = async (
    owner: TestUser,
    target: ShareTarget,
    people: { viewer?: TestUser; writer?: TestUser; revoked?: TestUser },
  ) => {
    let viewId: string | null = null;
    if (target === "view") {
      const created = await backend.callFunction<{ view: { id: string } }>(
        "create-view",
        {
          as: owner,
          body: {
            title: "Web pages",
            scope: {
              version: 1,
              expression: { type: "contentType", contentType: "web" },
            },
          },
        },
      );
      expect(created.status).toBe(200);
      viewId = created.body.view.id;
    }
    const pageId =
      target === "view"
        ? null
        : "page" in target
          ? target.page
          : await page(owner);
    const id = await insert(
      `insert into public.shared_resources
         (owner_user_id, resource_type, resource_id, view_id, external_id, access_mode)
       values ($1, $2, $3, $4, $5, 'granted')`,
      [
        owner.id,
        viewId ? "view" : "library_entry",
        pageId,
        viewId,
        target !== "view" && "pageAddress" in target
          ? target.pageAddress
          : null,
      ],
    );
    for (const [role, person] of Object.entries(people)) {
      await insert(
        `insert into public.shared_resource_grants
           (shared_resource_id, grantee_user_id, role, revoked_at)
         values ($1, $2, $3, $4)`,
        [
          id,
          person.id,
          role === "viewer" ? "viewer" : "writer",
          role === "revoked" ? new Date() : null,
        ],
      );
    }
  };

  const presenceRows = async (person: TestUser, cards: string[]) => {
    const { data, error } = await person.client.rpc(
      "get_search_result_note_presence",
      { p_result_content_entity_ids: cards, p_user_id: person.id },
    );
    if (error) throw error;
    return data;
  };
  /** The names of the values that are true for one card. */
  const presence = async (person: TestUser, card: string) => {
    const rows = await presenceRows(person, [card]);
    expect(rows).toHaveLength(1);
    return Object.entries(rows[0]!)
      .filter(([, value]) => value === true)
      .map(([name]) => name);
  };
  /** The notes that the linked content of one card names, by their ID. */
  const listedNotes = async (
    person: TestUser,
    card: string,
    includeNotes: unknown,
  ) => {
    const { data, error } = await serviceClient.rpc(
      "memex_library_browse_references",
      {
        p_user_id: person.id,
        p_page_ids: [card],
        p_include_notes: includeNotes as never,
      },
    );
    if (error) throw error;
    expect(data).toHaveLength(1);
    const relationships = data[0]!.reference_relationships as {
      sourceId: string;
    }[];
    return [...new Set(relationships.map(({ sourceId }) => sourceId))].sort();
  };

  return {
    backend,
    entity,
    link,
    listedNotes,
    note,
    page,
    presence,
    presenceRows,
    share,
    user,
  };
}

const OWN_NOTE = ["own_has_annotations", "own_has_references"];
const OTHER_NOTE = ["others_have_annotations", "others_have_references"];

describe("the note check of the visible cards", () => {
  test("shows own notes, also private ones, and no note without a card", async () => {
    const { entity, link, note, page, presence, presenceRows, user } =
      await setup();
    const me = await user();
    const empty = await page(me);
    const withPrivate = await page(me);
    await note(me, withPrivate, { isPrivate: true });
    const oldLink = await page(me);
    await note(me, oldLink, { relation: null });
    const otherLinks = await page(me);
    await note(me, otherLinks, { relation: "selector" });
    await note(me, otherLinks, { relation: "reply" });
    const linkedPage = await page(me);
    await link(empty, linkedPage, "reference");

    expect(await presence(me, empty)).toEqual([]);
    expect(await presence(me, withPrivate)).toEqual(OWN_NOTE);
    expect(await presence(me, oldLink)).toEqual(OWN_NOTE);
    expect(await presence(me, otherLinks)).toEqual([]);
    expect(await presence(me, linkedPage)).toEqual([]);

    const selector = await entity("selector", me, null);
    const cards = [oldLink, empty, selector, oldLink, randomUUID()];
    expect(
      (await presenceRows(me, cards)).map(
        (row) => row.result_content_entity_id,
      ),
    ).toEqual([oldLink, empty]);
    expect(await presenceRows(me, [])).toEqual([]);
  });

  test("shows the notes of an owner and a writer, but not of a viewer or after a revoked grant", async () => {
    const { note, page, presence, share, user } = await setup();
    const [owner, writer, viewer, revoked, stranger] = await Promise.all([
      user(),
      user(),
      user(),
      user(),
      user(),
    ]);
    const people = { writer, viewer, revoked };
    const cardWithNoteOf = async (author: TestUser, isPrivate = false) => {
      // No owner: everybody who saves this page has the same card.
      const card = await page(null);
      await note(author, card, { isPrivate });
      return card;
    };
    await share(owner, "view", people);

    const ownerCard = await cardWithNoteOf(owner);
    expect(await presence(viewer, ownerCard)).toEqual(OTHER_NOTE);
    expect(await presence(writer, ownerCard)).toEqual(OTHER_NOTE);
    expect(await presence(revoked, ownerCard)).toEqual([]);
    expect(await presence(stranger, ownerCard)).toEqual([]);

    const writerCard = await cardWithNoteOf(writer);
    expect(await presence(owner, writerCard)).toEqual(OTHER_NOTE);
    expect(await presence(viewer, writerCard)).toEqual(OTHER_NOTE);
    expect(await presence(stranger, writerCard)).toEqual([]);

    for (const author of [viewer, revoked, stranger]) {
      expect(await presence(owner, await cardWithNoteOf(author))).toEqual([]);
    }
    for (const author of [owner, writer]) {
      const card = await cardWithNoteOf(author, true);
      expect(await presence(viewer, card)).toEqual([]);
    }
  });

  test("finds a shared library entry by its page and by its address", async () => {
    const { note, page, presence, share, user } = await setup();
    const [owner, viewer] = await Promise.all([user(), user()]);
    const shared = await page(owner);
    const byAddress = randomUUID();
    const sharedByAddress = await page(owner, byAddress);
    const notShared = await page(owner);
    // Another person's copy of the shared page is the same page.
    const copyAddress = randomUUID();
    const original = await page(owner, copyAddress);
    const copy = await page(viewer, copyAddress);
    for (const card of [shared, sharedByAddress, notShared, original]) {
      await note(owner, card);
    }
    await share(owner, { page: shared }, { viewer });

    expect(await presence(viewer, shared)).toEqual(OTHER_NOTE);
    expect(await presence(viewer, notShared)).toEqual([]);
    expect(await presence(viewer, sharedByAddress)).toEqual([]);
    await share(owner, { pageAddress: byAddress }, { viewer });
    expect(await presence(viewer, sharedByAddress)).toEqual(OTHER_NOTE);
    expect(await presence(viewer, copy)).toEqual([]);
    await share(owner, { page: original }, { viewer });
    expect(await presence(viewer, copy)).toEqual(OTHER_NOTE);
    expect(await presence(owner, copy)).toEqual(OWN_NOTE);
  });

  test("shows replies, but no private reply of another person", async () => {
    const { note, page, presence, share, user } = await setup();
    const [owner, viewer] = await Promise.all([user(), user()]);
    const card = await page(null);
    const parent = await note(owner, card);
    await share(owner, "view", { viewer });

    await note(owner, parent, { relation: "reply", isPrivate: true });
    expect(await presence(viewer, card)).toEqual(OTHER_NOTE);
    expect(await presence(owner, card)).toEqual([
      ...OWN_NOTE,
      "own_has_replies",
    ]);
    await note(viewer, parent, { relation: "reply", isPrivate: true });
    expect(await presence(viewer, card)).toEqual([
      "own_has_replies",
      ...OTHER_NOTE,
    ]);
    expect(await presence(owner, card)).toEqual([
      ...OWN_NOTE,
      "own_has_replies",
    ]);
    await note(owner, parent, { relation: "reply" });
    expect(await presence(viewer, card)).toEqual([
      "own_has_replies",
      ...OTHER_NOTE,
      "others_have_replies",
    ]);
  });

  test("treats a card that is a note by the same rules", async () => {
    const { link, note, page, presence, share, user } = await setup();
    const [owner, viewer] = await Promise.all([user(), user()]);
    const target = await page(owner);
    const plain = await note(owner, null);
    const withLink = await note(owner, target);
    const secret = await note(owner, target, { isPrivate: true });
    await link(await note(viewer, null), secret, "reply");
    await share(owner, "view", { viewer });

    expect(await presence(owner, plain)).toEqual([]);
    expect(await presence(owner, withLink)).toEqual(["own_has_references"]);
    expect(await presence(viewer, withLink)).toEqual([
      "others_have_references",
    ]);
    expect(await presence(owner, secret)).toEqual([
      "own_has_references",
      "others_have_replies",
    ]);
    expect(await presence(viewer, secret)).toEqual([]);
  });

  test("refuses to answer for another person", async () => {
    const { backend, note, page, user } = await setup();
    const [owner, other] = await Promise.all([user(), user()]);
    const card = await page(owner);
    await note(owner, card, { isPrivate: true });
    const { data, error } = await other.client.rpc(
      "get_search_result_note_presence",
      { p_result_content_entity_ids: [card], p_user_id: owner.id },
    );
    expect({ data, error }).toEqual({ data: [], error: null });
    const asService = await backend.serviceClient.rpc(
      "get_search_result_note_presence",
      { p_result_content_entity_ids: [card], p_user_id: owner.id },
    );
    expect(asService.data?.[0]).toMatchObject({ own_has_annotations: true });
  });
});

describe("the linked content of the visible cards", () => {
  test("names only the notes that the request asks for", async () => {
    const { listedNotes, note, page, share, user } = await setup();
    const [me, owner, viewer] = await Promise.all([user(), user(), user()]);
    const card = await page(null);
    const mine = await note(me, card, { relation: null });
    const secret = await note(me, card, { isPrivate: true });
    const shared = await note(owner, card);
    await note(owner, card, { isPrivate: true });
    await note(viewer, card);
    const reply = await note(owner, mine, { relation: "reply" });
    await note(owner, mine, { relation: "reply", isPrivate: true });
    await share(owner, "view", { writer: me, viewer });
    const expectNotes = async (includeNotes: unknown, ids: string[]) =>
      expect(await listedNotes(me, card, includeNotes)).toEqual(ids.sort());

    for (const none of [false, null, {}, { excludePrivate: true }]) {
      await expectNotes(none, []);
    }
    await expectNotes(true, [mine, secret]);
    await expectNotes({ personal: true }, [mine, secret]);
    await expectNotes({ personal: true, excludePrivate: true }, [mine]);
    await expectNotes({ social: true }, [shared]);
    await expectNotes({ personal: true, social: true }, [
      mine,
      secret,
      shared,
      reply,
    ]);
  });
});

/** The data blocks that one call reads, after a first call to fill caches. */
async function blocksRead(client: PoolClient, sql: string, values: unknown[]) {
  await client.query(sql, values);
  const { rows } = await client.query<{
    "QUERY PLAN": [
      { Plan: { "Shared Hit Blocks": number; "Shared Read Blocks": number } },
    ];
  }>(`explain (analyze, buffers, format json) ${sql}`, values);
  const plan = rows[0]!["QUERY PLAN"][0].Plan;
  return plan["Shared Hit Blocks"] + plan["Shared Read Blocks"];
}

test("the work does not grow with the notes on other cards", async () => {
  const { backend, note, page, user } = await setup();
  const me = await user();
  // The planner now expects very few notes, so starting from all notes of a
  // person looks cheap to it. The lookup must start from the cards anyway.
  await backend.db.query(
    "analyze public.content_entities, public.content_entities_relationships",
  );
  const cards: string[] = [];
  for (let index = 0; index < 5; index++) {
    const card = await page(me);
    await note(me, card);
    cards.push(card);
  }
  const client = await backend.db.connect();
  try {
    await client.query("begin");
    const measure = async () => {
      const presence = await blocksRead(
        client,
        "select * from public.get_search_result_note_presence($1::uuid[], $2::uuid)",
        [cards, me.id],
      );
      const references: number[] = [];
      for (const includeNotes of ["false", "true"]) {
        references.push(
          await blocksRead(
            client,
            "select * from public.memex_library_browse_references($2::uuid, $1::uuid[], $3::jsonb)",
            [cards, me.id, includeNotes],
          ),
        );
      }
      return { presence, references };
    };
    const before = await measure();
    await client.query(
      `with other_card as (
         insert into public.content_entities (type, user_id, external_id)
         values ('web', $1, gen_random_uuid()::text) returning id
       ), notes as (
         insert into public.content_entities (type, user_id)
         select 'annotation', $1 from generate_series(1, 1500) returning id
       )
       insert into public.content_entities_relationships
         (source_id, target_id, relationship_type)
       select notes.id, other_card.id, 'reference' from notes, other_card`,
      [me.id],
    );
    const after = await measure();
    // Bigger indexes can add a level to a lookup. Reading each of the 1,500
    // notes adds thousands of blocks.
    const limit = (blocks: number) => blocks * 2 + 100;
    expect(after.presence).toBeLessThan(limit(before.presence));
    for (const [index, blocks] of after.references.entries()) {
      expect(blocks).toBeLessThan(limit(before.references[index]!));
    }
  } finally {
    await client.query("rollback");
    client.release();
  }
});
