import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { createTestTag } from "../../core/tests/test-app-paths";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close(), 60_000);
  const owner = await backend.createUser({ initialize: false });
  const other = await backend.createUser({ initialize: false });
  const own = await createTestTag(owner, "Bread");
  const foreign = await createTestTag(other, "Sourdough");
  const id = randomUUID();
  const save = (tag_ids: string[], text = owner.email, receipt = false) =>
    backend.callFunction("save-content-entity", {
      as: owner,
      body: {
        data: {
          id,
          type: "annotation",
          text,
          content: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text }] }],
          },
          tag_ids,
        },
        skipEnrichmentScheduling: true,
        ...(receipt ? { responseMode: "receipt" } : {}),
      },
    });
  const note = async () =>
    (
      await backend.db.query(
        `select c.metadata->>'text' as text, t.tag_id
         from public.content_entities c
         left join public.user_content_entity_tags t on t.content_entity_id = c.id
        where c.id = $1`,
        [id],
      )
    ).rows;
  const rule = async () =>
    (
      await backend.db.query(
        "select * from public.user_auto_tagging_rules where id = $1",
        [id],
      )
    ).rows;
  const createRule = (fields: object) =>
    backend.callFunction("create-auto-tagging-rule", {
      as: owner,
      body: { data: { id, tag_id: own, add_tag_ids: [own], ...fields } },
    });
  return {
    backend,
    owner,
    other,
    own,
    foreign,
    id,
    save,
    note,
    createRule,
    rule,
  };
}

it("rejects private tags before writing a note or queuing a save", async () => {
  const { backend, id, owner, own, foreign, save, note } = await setup();
  for (const receipt of [false, true]) {
    const denied = await save([own, foreign], owner.email, receipt);
    const { rows } = await backend.db.query(
      `select
         exists(select from public.content_entities where id = $1) as note,
         exists(select from public.user_content_entities where content_id = $1) as library,
         exists(select from public.user_content_entity_tags where content_entity_id = $1) as tags,
         exists(select from public.content_processing_requests where user_id = $2) as processing,
         exists(select from public.qdrant_search_sync_queue where content_id = $1) as indexing`,
      [id, owner.id],
    );
    expect(rows).toEqual([
      {
        note: false,
        library: false,
        tags: false,
        processing: false,
        indexing: false,
      },
    ]);
    expect(denied.status).toBe(403);
  }
  expect((await save([own])).status).toBe(200);
  expect(await note()).toEqual([{ text: owner.email, tag_id: own }]);
});

it("rolls back the note edit and its tag changes when one tag is private to someone else", async () => {
  const { owner, other, own, foreign, save, note } = await setup();
  expect((await save([own])).status).toBe(200);
  const before = await note();
  expect(before).toEqual([{ text: owner.email, tag_id: own }]);
  expect((await save([own, foreign], other.email)).status).toBe(403);
  expect(await note()).toEqual(before);
});

it("checks both direct inserts and replacements of a note tag", async () => {
  const { backend, owner, own, foreign, id, save, note } = await setup();
  expect((await save([own])).status).toBe(200);
  const tags = owner.client.from("user_content_entity_tags");
  const insert = await tags.insert({
    user_id: owner.id,
    content_entity_id: id,
    tag_id: foreign,
  });
  expect(insert.error?.code).toBe("42501");
  const update = await tags
    .update({ tag_id: foreign })
    .eq("content_entity_id", id);
  expect(update.error?.code).toBe("42501");

  // Some reads follow the library ID even if a patch changes the content ID.
  const pageId = randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, '{}')`,
    [pageId, owner.id],
  );
  await backend.db.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [owner.id, pageId],
  );
  const moved = await tags
    .update({ content_entity_id: pageId, tag_id: foreign })
    .eq("user_library_id", id);
  expect(moved.error?.code).toBe("42501");
  expect(await note()).toEqual([{ text: owner.email, tag_id: own }]);
});

function condition(tagId: string) {
  return { type: "not", child: { type: "tag", tagId } };
}

it("checks the primary tag, every action and nested conditions on rule creation", async () => {
  const { own, foreign, createRule, rule } = await setup();
  for (const fields of [
    { tag_id: foreign },
    { add_tag_ids: [own, foreign] },
    { condition_expression: condition(foreign) },
  ]) {
    expect((await createRule(fields)).status).toBeGreaterThanOrEqual(400);
    expect(await rule()).toEqual([]);
  }
});

it("keeps the original rule after denied direct and trusted updates", async () => {
  const { backend, owner, own, foreign, id, createRule, rule } = await setup();
  expect(
    (await createRule({ condition_expression: condition(own) })).status,
  ).toBe(200);
  const before = await rule();
  expect(before).toMatchObject([{ tag_id: own, add_tag_ids: [own] }]);
  for (const client of [owner.client, backend.serviceClient]) {
    for (const fields of [
      { tag_id: foreign },
      { add_tag_ids: [own, foreign] },
      { condition_expression: condition(foreign) },
    ]) {
      const result = await client
        .from("user_auto_tagging_rules")
        .update(fields)
        .eq("id", id);
      expect(result.error?.code).toBe("42501");
      expect(await rule()).toEqual(before);
    }
  }
  expect(
    (await owner.client.from("user_tags").delete().eq("id", own)).error,
  ).toBeNull();
  expect(await rule()).toMatchObject([
    { tag_id: null, add_tag_ids: [], enabled: false },
  ]);
});

it("allows a shared view tag on a note while keeping direct rule actions owner-only", async () => {
  const { backend, owner, other, own, foreign, save, note, createRule, rule } =
    await setup();
  const view = await backend.callFunction<{ view: { id: string } }>(
    "create-view",
    {
      as: other,
      body: {
        title: other.email,
        scope: { version: 1, expression: { type: "tag", tagId: foreign } },
      },
    },
  );
  expect(view.status).toBe(200);
  const share = await backend.callFunction<{ publicToken: string }>(
    "share-view",
    {
      as: other,
      body: { viewId: view.body.view.id, accessMode: "public_link_contribute" },
    },
  );
  expect(share.status).toBe(200);
  const join = await backend.callFunction("join-view", {
    as: owner,
    body: { token: share.body.publicToken, role: "writer" },
  });
  expect(join.status).toBe(200);
  expect((await save([foreign])).status).toBe(200);
  expect(await note()).toEqual([{ text: owner.email, tag_id: foreign }]);
  const result = await owner.client.from("user_auto_tagging_rules").insert({
    user_id: owner.id,
    tag_id: foreign,
    add_tag_ids: [foreign],
  });
  expect(result.error?.code).toBe("42501");

  expect((await createRule({ add_tag_ids: [own, foreign] })).status).toBe(200);
  await backend.db.query(
    `update public.shared_resource_grants set revoked_at = now()
       where grantee_user_id = $1`,
    [owner.id],
  );
  expect((await save([foreign], other.email)).status).toBeGreaterThanOrEqual(
    400,
  );
  expect(await note()).toEqual([{ text: owner.email, tag_id: foreign }]);
  expect(
    (await owner.client.from("user_tags").delete().eq("id", own)).error,
  ).toBeNull();
  expect(await rule()).toMatchObject([
    { tag_id: foreign, add_tag_ids: [foreign] },
  ]);
});

it("accepts the hidden tag and rule created together for a view filter", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser({ initialize: false });
  const created = await backend.callFunction<{ view: { id: string } }>(
    "create-view",
    {
      as: owner,
      body: {
        title: "Memory",
        scope: {
          version: 1,
          expression: { type: "aiFilter", aiFilterId: "memory" },
        },
        aiFilters: [{ id: "memory", prompt: "Memory" }],
      },
    },
  );
  expect(created.status).toBe(200);
  const { rows } = await backend.db.query(
    `select t.hidden, r.user_id, r.add_tag_ids, t.id
       from public.view_ai_filter_artifacts a
       join public.user_tags t on t.id = a.tag_id
       join public.user_auto_tagging_rules r on r.id = a.auto_tagging_rule_id and r.tag_id = t.id
      where a.view_id = $1`,
    [created.body.view.id],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    hidden: true,
    user_id: owner.id,
    add_tag_ids: [rows[0].id],
  });
});

it("lets an edit retain a deleted condition tag but refuses a new or restored reference", async () => {
  const { owner, foreign, id, createRule, rule } = await setup();
  const deleted = await createTestTag(owner, "Yeast");
  expect(
    (await createRule({ condition_expression: condition(deleted) })).status,
  ).toBe(200);
  expect(
    (await owner.client.from("user_tags").delete().eq("id", deleted)).error,
  ).toBeNull();
  const update = (tagId: string) =>
    owner.client
      .from("user_auto_tagging_rules")
      .update({ condition_expression: { type: "tag", tagId } })
      .eq("id", id);
  expect((await update(deleted)).error).toBeNull();
  const retained = await rule();
  expect(retained).toMatchObject([
    { condition_expression: { type: "tag", tagId: deleted } },
  ]);
  expect((await update(foreign)).error?.code).toBe("42501");
  expect(await rule()).toEqual(retained);
  expect(
    (
      await owner.client
        .from("user_auto_tagging_rules")
        .update({ condition_expression: null })
        .eq("id", id)
    ).error,
  ).toBeNull();
  expect((await update(deleted)).error?.code).toBe("42501");
  expect(await rule()).toMatchObject([{ condition_expression: null }]);
});

it("refuses malformed tag references without a database cast error", async () => {
  const { owner, id, createRule, rule, save, note } = await setup();
  expect((await save([owner.email])).status).toBe(403);
  expect(await note()).toEqual([]);
  expect((await createRule({})).status).toBe(200);
  const before = await rule();
  const result = await owner.client
    .from("user_auto_tagging_rules")
    .update({
      condition_expression: condition(owner.email),
    })
    .eq("id", id);
  expect(result.error?.code).toBe("42501");
  expect(await rule()).toEqual(before);
});

it("finds a shared tag beyond the first 1,000 grants", async () => {
  const { backend, owner, other, own, foreign, save, note } = await setup();
  const scope = { version: 1, expression: { type: "tag", tagId: foreign } };
  const empty = {
    version: 1,
    expression: { type: "group", operator: "AND", children: [] },
  };
  await backend.db.query(
    `with claims as materialized (
        select set_config('request.jwt.claims', '{"role":"service_role"}', true)
      ), items as materialized (
        select public.create_view_with_ai($1, n::text,
          case when n=1 then $3::jsonb else $4::jsonb end) as id, n
        from claims, generate_series(1,1001) n
      ), links as (
        insert into public.shared_resources (owner_user_id,resource_type,view_id,access_mode)
        select $1,'view',id,'granted' from items returning id, view_id
      )
      insert into public.shared_resource_grants(id,shared_resource_id,grantee_user_id,role,created_at)
      select case when n=1 then overlay(gen_random_uuid()::text placing 'f' from 1 for 1)::uuid
                  else overlay(gen_random_uuid()::text placing '0' from 1 for 1)::uuid end,
        links.id,$2,'viewer',now() - case when n=1 then interval '1 day' else interval '0' end
      from links join items on items.id=links.view_id`,
    [other.id, owner.id, scope, empty],
  );
  expect((await save([foreign])).status).toBe(200);
  expect(await note()).toEqual([{ text: owner.email, tag_id: foreign }]);
  const privateTag = await createTestTag(other, "Rye");
  expect((await save([foreign, privateTag])).status).toBe(403);
  expect(await note()).toEqual([{ text: owner.email, tag_id: foreign }]);

  // Put a writer's tag on the last owned view in UUID order.
  await backend.db.query(
    `update public.shared_resource_grants set role='writer'
      where grantee_user_id=$1 and shared_resource_id=(
        select id from public.shared_resources where owner_user_id=$2
        order by view_id desc limit 1
      )`,
    [owner.id, other.id],
  );
  await backend.db.query(
    `with claims as materialized (
       select set_config('request.jwt.claims', '{"role":"service_role"}', true)
     )
     select public.update_view_with_ai($1,
       (select id from public.views where user_id=$1 order by id desc limit 1),
       p_editor_scope => $2::jsonb) from claims`,
    [other.id, { version: 1, expression: { type: "tag", tagId: own } }],
  );
  const writerNote = randomUUID();
  const saveAsViewOwner = () =>
    backend.callFunction("save-content-entity", {
      as: other,
      body: {
        data: {
          id: writerNote,
          type: "annotation",
          text: other.email,
          content: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: other.email }],
              },
            ],
          },
          tag_ids: [own],
        },
        skipEnrichmentScheduling: true,
      },
    });
  expect((await saveAsViewOwner()).status).toBe(200);
  await backend.db.query(
    "update public.shared_resource_grants set role='viewer' where grantee_user_id=$1 and role='writer'",
    [owner.id],
  );
  expect((await saveAsViewOwner()).status).toBe(403);
}, 60_000);
