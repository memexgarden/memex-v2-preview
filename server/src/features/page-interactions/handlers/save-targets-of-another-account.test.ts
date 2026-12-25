/**
 * Backend entries: `execute-action` and `save-content-entity`. Two accounts
 * use the real handlers and the real database. A save cannot link to an item
 * that its user cannot open, and it cannot tell whether that item exists.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { TestStack } from "../../core/tests/index";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";
import { openCoreDatabase } from "../../self-hosting/runtime/test-core-database";

vi.setConfig({ testTimeout: 60_000 });

const REFUSAL = {
  status: 403,
  body: {
    error: "This item cannot be saved to your account.",
    message: "This item cannot be saved to your account.",
    errorCode: "SAVE_CONTENT_NOT_ALLOWED",
  },
};
const TAG_NOT_FOUND = {
  status: 400,
  body: expect.objectContaining({ message: "Tag not found" }),
};

let database: Awaited<ReturnType<typeof openCoreDatabase>>;
let runtime: Awaited<ReturnType<typeof startTestFunctionRuntime>>;

beforeAll(async () => {
  database = await openCoreDatabase();
  runtime = await startTestFunctionRuntime(
    {
      apiUrl: database.restOrigin,
      baseUrl: "http://127.0.0.1:9",
      publishableKey: randomUUID(),
      serviceRoleKey: database.secretKey,
      qdrantUrl: "http://127.0.0.1:9",
      qdrantApiKey: randomUUID(),
    } as TestStack,
    {},
  );
}, 180_000);
afterAll(async () => {
  await runtime?.close();
  await database?.close();
});

type Row = Record<string, unknown>;

async function createAccount() {
  const id = randomUUID();
  const apiKey = randomUUID();
  await database.query(
    'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1, $2, $2, true)',
    [id, `${id}@example.com`],
  );
  await database.query(
    `insert into public.user_profiles (id, email, settings) values ($1, $2, $3)
     on conflict (id) do update set settings = excluded.settings`,
    [
      id,
      `${id}@example.com`,
      JSON.stringify({ mcpServer: { apiKey, config: { apiKey } } }),
    ],
  );
  const call = async (name: string, body: object) => {
    const response = await fetch(`${runtime.functionsUrl}/${name}`, {
      method: "POST",
      headers: { "x-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Row };
  };
  return {
    id,
    call,
    act: (actionId: string, input: object) =>
      call("execute-action", { actionId, input }),
  };
}
type Account = Awaited<ReturnType<typeof createAccount>>;

/** An item in the library of the account. No account owns it without one. */
async function addItem(owner: Account | null, type: string, metadata: object) {
  const id = randomUUID();
  await database.query(
    `insert into public.content_entities (id, type, user_id, external_id, metadata)
     values ($1, $2, $3, $4, $5)`,
    [
      id,
      type,
      owner?.id ?? null,
      type === "annotation" ? null : `https://example.com/${id}`,
      JSON.stringify(metadata),
    ],
  );
  if (owner) {
    await database.query(
      `insert into public.user_content_entities (user_id, content_id, content_type)
       values ($1, $2, $3)`,
      [owner.id, id, type],
    );
  }
  return id;
}

async function addTag(owner: Account) {
  const [{ id }] = await database.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, 'Reading') returning id",
    [owner.id],
  );
  return id;
}

const link = (sourceId: string, targetId: string, type: string) =>
  database.query(
    `insert into public.content_entities_relationships
       (source_id, target_id, relationship_type) values ($1, $2, $3)`,
    [sourceId, targetId, type],
  );

/** Runs accepted saves. Their background work has no model and no index here. */
const acceptSaves = (run: () => Promise<void>) =>
  withExpectedConsoleCalls({
    expectations: [
      { method: "error" as const, messageIncludes: "Failed to summarize text" },
      {
        method: "error" as const,
        messageIncludes: "Failed to generate default summary",
      },
      {
        method: "error" as const,
        messageIncludes: "Internal function invocation failed",
      },
      { method: "error" as const, messageIncludes: "chunk_text" },
      { method: "warn" as const, messageIncludes: "Auto-tagging failed" },
    ].map((expectation) => ({ ...expectation, minCalls: 0 })),
    run: async () => {
      await run();
      await runtime.waitForBackgroundTasks();
    },
  });

const linksOf = async (sourceId: unknown) =>
  (
    await database.query<{ target_id: string }>(
      `select target_id from public.content_entities_relationships
        where source_id = $1`,
      [sourceId],
    )
  ).map((row) => row.target_id);

/** Every row that a save, its background work or the search index can add. */
const readAll = () =>
  Promise.all(
    [
      "content_entities",
      "content_entities_relationships",
      "user_content_entities",
      "user_content_entity_tags",
      "user_tags",
      "content_processing_requests",
      "qdrant_search_sync_queue",
      "user_failed_url_inbox",
    ].map((table) =>
      database.query(
        `select to_jsonb(row) as row from public.${table} row
          order by to_jsonb(row)::text`,
        [],
      ),
    ),
  );

const reference = (contentId: string) => ({
  type: "memex-reference",
  attrs: { contentId },
});
const note = (targetId: string, fields: object = {}) => ({
  data: {
    id: randomUUID(),
    type: "annotation",
    content: {
      type: "doc",
      content: [
        reference(targetId),
        { type: "paragraph", content: [{ type: "text", text: "A thought" }] },
      ],
    },
    tag_ids: [],
  },
  skipEnrichmentScheduling: true,
  ...fields,
});
const highlight = (targetId: string, fields: object = {}) => ({
  id: randomUUID(),
  type: "selector",
  selector_type: "drawing",
  // Accounts share a text highlight with the same address and quote.
  external_id: `https://example.com/${randomUUID()}`,
  quote: "A passage",
  target_id: targetId,
  ...fields,
});

async function sharePage(owner: Account, contentId: string) {
  const shared = await owner.call("ensure-shared-library-entry-link", {
    contentId,
    accessMode: "public_link_contribute",
  });
  expect(shared.status, JSON.stringify(shared.body)).toBe(200);
  return shared.body.sharedResourceId as string;
}

const grant = (sharedResourceId: string, account: Account, role: string) =>
  database.query(
    `insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role) values ($1, $2, $3)`,
    [sharedResourceId, account.id, role],
  );

it("refuses a new note on an item that the user cannot open, and stores nothing", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const targets = {
    pdf: await addItem(owner, "pdf", { title: "A contract" }),
    "private note": await addItem(owner, "annotation", {
      text: "A secret",
      private: true,
    }),
    "personal page": await addItem(owner, "web", {
      title: "An inbox",
      public_web_scope: "user-scoped-web",
    }),
    highlight: await addItem(owner, "selector", {
      selector_type: "drawing",
      quote: "A secret area",
    }),
    chat: await addItem(owner, "chatThread", { title: "A chat" }),
    "missing item": randomUUID(),
  };
  const before = await readAll();

  for (const [name, contentId] of Object.entries(targets)) {
    const created = await user.act("notes.create", {
      contentId,
      textRange: { quote: "A passage" },
      text: "A thought",
    });
    expect(created, name).toEqual(REFUSAL);
  }
  expect(await readAll()).toEqual(before);
});

it("refuses each other way to link a save to an item of another account", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const pdfId = await addItem(owner, "pdf", { title: "A contract" });
  const ownId = await addItem(user, "pdf", { title: "Own" });
  const shareId = await sharePage(
    owner,
    await addItem(owner, "pdf", { title: "Shared" }),
  );
  const [{ resource_id: sharedId }] = await database.query<{
    resource_id: string;
  }>("select resource_id from public.shared_resources where id = $1", [
    shareId,
  ]);
  const clientReferenceId = randomUUID();
  const saves = {
    "a reference in the text": note(pdfId),
    "a related item": note(ownId, { relatedContentIds: [pdfId] }),
    "a drawing": { data: highlight(pdfId) },
    "a text highlight": {
      data: highlight(pdfId, { selector_type: "text_selector" }),
    },
    "a highlight in a note": note(clientReferenceId, {
      unsavedReferences: [{ clientReferenceId, entity: highlight(pdfId) }],
    }),
    "the ID in the data of a highlight": note(pdfId, {
      unsavedReferences: [
        { clientReferenceId, entity: { ...highlight(ownId), id: pdfId } },
      ],
    }),
    "a second item next to a shared one": note(sharedId, {
      sharedResourceId: shareId,
      relatedContentIds: [pdfId],
    }),
    "a save that answers with a receipt": note(pdfId, {
      responseMode: "receipt",
    }),
  };
  const before = await readAll();

  for (const [name, save] of Object.entries(saves)) {
    expect(await user.call("save-content-entity", save), name).toEqual(REFUSAL);
  }
  const batch = await user.call("save-content-entity", {
    items: [note(pdfId)],
  });
  expect(batch.body).toEqual({
    results: [
      {
        ok: false,
        error: REFUSAL.body.message,
        errorCode: REFUSAL.body.errorCode,
      },
    ],
  });
  expect(await readAll()).toEqual(before);
});

it("saves a note on an own item, a public page and a public note", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const targets = {
    "own item": await addItem(user, "pdf", { title: "Own" }),
    "public page": await addItem(null, "web", { title: "Public" }),
    "public note": await addItem(owner, "annotation", { text: "An idea" }),
  };
  await acceptSaves(async () => {
    for (const [name, targetId] of Object.entries(targets)) {
      const save = note(targetId);
      const saved = await user.call("save-content-entity", save);
      expect(saved.status, `${name}: ${JSON.stringify(saved.body)}`).toBe(200);
      expect(await linksOf(save.data.id), name).toContain(targetId);

      const created = await user.act("notes.create", {
        contentId: targetId,
        textRange: { quote: "A passage" },
        text: "A thought",
      });
      expect(created.status, `${name}: ${JSON.stringify(created.body)}`).toBe(
        200,
      );
    }
  });
});

it("saves notes on a shared page and on its highlights, and an edit after the share ended", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const pageId = await addItem(owner, "pdf", { title: "Shared" });
  const highlights = {
    open: await addItem(owner, "selector", highlight(pageId)),
    hidden: await addItem(owner, "selector", highlight(pageId)),
  };
  for (const id of Object.values(highlights))
    await link(id, pageId, "selector");
  const privateNoteId = await addItem(owner, "annotation", {
    text: "A secret",
    private: true,
  });
  await link(privateNoteId, highlights.hidden, "reference");
  const save = (body: object) => user.call("save-content-entity", body);

  expect(await save(note(highlights.open))).toEqual(REFUSAL);
  await grant(await sharePage(owner, pageId), user, "writer");

  const onPage = note(pageId);
  await acceptSaves(async () => {
    for (const body of [
      onPage,
      note(highlights.open),
      { data: highlight(pageId, { selector_type: "text_selector" }) },
    ]) {
      const saved = await save(body);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
  });
  expect(await save(note(highlights.hidden))).toEqual(REFUSAL);

  await database.query(
    "update public.shared_resource_grants set revoked_at = now() where grantee_user_id = $1",
    [user.id],
  );
  // The own library also gives access, and no note is in it.
  await database.query(
    "delete from public.user_content_entities where user_id = $1 and content_id = $2",
    [user.id, pageId],
  );
  expect((await save(onPage)).status).toBe(200);
  expect(await save(note(pageId))).toEqual(REFUSAL);
});

it("saves a note on a page that a link lets everybody write on", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const pageId = await addItem(owner, "pdf", { title: "Shared" });
  const sharedResourceId = await sharePage(owner, pageId);
  const clientReferenceId = randomUUID();
  const save = note(pageId, {
    sharedResourceId,
    relatedContentIds: [pageId, clientReferenceId],
    unsavedReferences: [
      {
        clientReferenceId,
        entity: highlight(pageId, { selector_type: "text_selector" }),
      },
    ],
  });

  await acceptSaves(async () => {
    const saved = await user.call("save-content-entity", save);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  });
  const links = await linksOf(save.data.id);
  expect(links).toContain(pageId);
  // The note also links to the search text that the server makes from it.
  expect(await Promise.all(links.map(linksOf))).toContainEqual([pageId]);
});

it("leaves the tag of another account alone and says that it is not found", async () => {
  const [user, owner] = [await createAccount(), await createAccount()];
  const tagId = await addTag(owner);
  const readTag = () =>
    database.query("select * from public.user_tags where id = $1", [tagId]);
  const before = await readTag();

  const created = await user.act("tags.create", { id: tagId, name: "Taken" });
  expect(created.status).toBe(200);
  expect(created.body.output).not.toEqual({ id: tagId });
  for (const id of [tagId, randomUUID(), "no-id"]) {
    expect(await user.act("tags.update", { tagId: id, name: "Taken" })).toEqual(
      TAG_NOT_FOUND,
    );
    expect(await user.act("tags.delete", { tagId: id })).toEqual(TAG_NOT_FOUND);
  }
  expect(await readTag()).toEqual(before);

  const renamed = await owner.act("tags.update", { tagId, name: "Later" });
  expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
  expect(await readTag()).toMatchObject([{ name: "Later" }]);
  expect((await owner.act("tags.delete", { tagId })).status).toBe(200);
  expect(await readTag()).toEqual([]);
});
