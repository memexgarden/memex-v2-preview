import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const reader = await backend.createUser();
  const add = async (type: string, metadata: object) => {
    const id = randomUUID();
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, $2, $3, $4)`,
      [id, type, owner.id, JSON.stringify(metadata)],
    );
    return id;
  };
  const save = (contentEntityId: string, as = reader) =>
    backend.callFunction("save-user-library-entry", {
      as,
      body: { contentEntityId },
    });
  const entries = async (contentId: string) =>
    (
      await backend.db.query(
        "select user_id from public.user_content_entities where content_id = $1 order by user_id",
        [contentId],
      )
    ).rows;
  const read = async (contentId: string) => {
    const result = await backend.callFunction("get-content-entities", {
      as: reader,
      body: { contentIds: [contentId] },
    });
    expect(result.status).toBe(200);
    const { rows } = await backend.db.query(
      "select unnest(public.memex_accessible_content_ids($1, array[$2::uuid])) as id",
      [reader.id, contentId],
    );
    expect.soft(rows).toEqual([]);
    return result.body;
  };
  return { backend, owner, reader, add, save, entries, read };
}

it.each([
  ["pdf", { page_count: 1 }],
  ["selector", { selector_type: "text_selector" }],
  ["annotation", { private: true }],
  ["web", { public_web_scope: "user-scoped-web" }],
  ["chatThread", {}],
] as const)(
  "cannot gain access to another account's %s by saving its ID",
  async (type, metadata) => {
    const { add, save, entries, read } = await setup();
    const id = await add(type, metadata);
    expect(await read(id)).toEqual([]);
    const result = await save(id);
    expect.soft(await entries(id)).toEqual([]);
    expect.soft(await read(id)).toEqual([]);
    expect(result).toMatchObject({
      status: 403,
      body: { errorCode: "SAVE_CONTENT_NOT_ALLOWED" },
    });
  },
);

it("lets the owner and a reader with a direct grant save a PDF", async () => {
  const { backend, owner, reader, add, save, entries } = await setup();
  const id = await add("pdf", { page_count: 1 });
  expect((await save(id, owner)).status).toBe(200);
  const link = await backend.callFunction<{ sharedResourceId: string }>(
    "ensure-shared-library-entry-link",
    {
      as: owner,
      body: { contentId: id, accessMode: "public_link_contribute" },
    },
  );
  expect(link.status).toBe(200);
  await backend.db.query(
    `insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role) values ($1, $2, 'viewer')`,
    [link.body.sharedResourceId, reader.id],
  );
  expect((await save(id)).status).toBe(200);
  expect(await entries(id)).toEqual(
    [owner.id, reader.id].sort().map((user_id) => ({ user_id })),
  );
});

it("gives the same refusal for a missing item", async () => {
  const { save } = await setup();
  expect(await save(randomUUID())).toMatchObject({
    status: 403,
    body: { errorCode: "SAVE_CONTENT_NOT_ALLOWED" },
  });
});

it("lets a viewer save a PDF that matches a shared view", async () => {
  const { backend, owner, reader, add, save, entries } = await setup();
  const id = await add("pdf", { page_count: 1 });
  expect((await save(id, owner)).status).toBe(200);
  const view = await backend.callFunction<{ view: { id: string } }>(
    "create-view",
    {
      as: owner,
      body: {
        title: "PDF",
        scope: {
          version: 1,
          expression: { type: "contentType", contentType: "pdf" },
        },
      },
    },
  );
  expect(view.status).toBe(200);
  await backend.db.query(
    `with resource as (
       insert into public.shared_resources (owner_user_id, resource_type, view_id, access_mode)
       values ($1, 'view', $2, 'granted') returning id
     )
     insert into public.shared_resource_grants (shared_resource_id, grantee_user_id, role)
     select id, $3, 'viewer' from resource`,
    [owner.id, view.body.view.id, reader.id],
  );
  expect((await save(id)).status).toBe(200);
  expect(await entries(id)).toContainEqual({ user_id: reader.id });
});

async function sharedChat(accessMode: "granted" | "public_link") {
  const { backend, add, owner, reader, save, entries } = await setup();
  const pdfId = await add("pdf", { page_count: 1 });
  const chatId = await add("chatThread", {});
  for (const id of [pdfId, chatId]) {
    expect((await save(id, owner)).status).toBe(200);
  }
  await backend.db.query(
    `insert into public.content_entities_relationships (source_id, target_id, relationship_type)
     values ($1, $2, 'reference')`,
    [chatId, pdfId],
  );
  const link = await backend.callFunction<{
    sharedResourceId: string;
    publicToken: string;
  }>("ensure-shared-library-entry-link", {
    as: owner,
    body: { contentId: chatId, accessMode: "public_link" },
  });
  expect(link.status).toBe(200);
  const { sharedResourceId, publicToken } = link.body;
  if (accessMode === "granted") {
    await backend.db.query(
      "update public.shared_resources set access_mode = 'granted', public_token_hash = null, public_token = null where id = $1",
      [sharedResourceId],
    );
    await backend.db.query(
      `insert into public.shared_resource_grants (shared_resource_id, grantee_user_id, role)
       values ($1, $2, 'viewer')`,
      [sharedResourceId, reader.id],
    );
  }
  const saveReference = (as: typeof reader, context: object) =>
    backend.callFunction("save-user-library-entry", {
      as,
      body: { contentEntityId: pdfId, ...context },
    });
  return {
    backend,
    owner,
    reader,
    add,
    saveReference,
    entries,
    pdfId,
    sharedResourceId,
    publicToken,
  };
}

const denied = { status: 403, body: { errorCode: "SAVE_CONTENT_NOT_ALLOWED" } };

it("lets a chat reader save a referenced PDF by ID and refuses a stranger", async () => {
  const {
    backend,
    owner,
    reader,
    saveReference,
    entries,
    pdfId,
    sharedResourceId,
  } = await sharedChat("granted");
  const stranger = await backend.createUser();
  for (const context of [{}, { sharedResourceId }]) {
    expect(await saveReference(stranger, context)).toMatchObject(denied);
  }
  expect(await entries(pdfId)).toEqual([{ user_id: owner.id }]);
  const opened = await backend.callFunction("get-content-entities", {
    as: reader,
    body: { contentIds: [pdfId], sharedResourceId },
  });
  expect(opened.body).toMatchObject([{ id: pdfId }]);
  expect((await saveReference(reader, {})).status).toBe(200);
  expect(await entries(pdfId)).toContainEqual({ user_id: reader.id });
});

it("checks the public chat link and the reference before saving a PDF", async () => {
  const {
    backend,
    reader,
    saveReference,
    entries,
    pdfId,
    publicToken,
    sharedResourceId,
  } = await sharedChat("public_link");
  expect(publicToken).toBeTruthy();
  expect(await saveReference(reader, {})).toMatchObject(denied);
  expect(
    await saveReference(reader, { publicToken: randomUUID() }),
  ).toMatchObject(denied);
  expect(
    await saveReference(reader, {
      publicToken,
      sharedResourceId: randomUUID(),
    }),
  ).toMatchObject(denied);
  expect((await saveReference(reader, { publicToken })).status).toBe(200);
  expect(await entries(pdfId)).toContainEqual({ user_id: reader.id });
  const viewer = await backend.createUser();
  expect((await saveReference(viewer, { sharedResourceId })).status).toBe(200);
});

it("refuses a PDF outside the chat and a PDF after the grant ends", async () => {
  const {
    backend,
    owner,
    add,
    reader,
    entries,
    pdfId,
    saveReference,
    sharedResourceId,
  } = await sharedChat("granted");
  const otherId = await add("pdf", { page_count: 1 });
  expect(
    await saveReference(reader, { contentEntityId: otherId, sharedResourceId }),
  ).toMatchObject(denied);
  expect(await entries(otherId)).toEqual([]);
  await backend.db.query(
    "update public.shared_resource_grants set revoked_at = now() where shared_resource_id = $1",
    [sharedResourceId],
  );
  for (const context of [{}, { sharedResourceId }]) {
    expect(await saveReference(reader, context)).toMatchObject(denied);
  }
  expect(await entries(pdfId)).toEqual([{ user_id: owner.id }]);
});

it("uses the grant stored when a signed-in reader opens the chat link", async () => {
  const { backend, reader, pdfId, publicToken, saveReference, entries } =
    await sharedChat("public_link");
  const opened = await backend.callFunction("get-content-entities", {
    as: reader,
    body: { contentIds: [pdfId], publicToken },
  });
  expect(opened.body).toMatchObject([{ id: pdfId }]);
  expect((await saveReference(reader, {})).status).toBe(200);
  expect(await entries(pdfId)).toContainEqual({ user_id: reader.id });
});
