import { expect, it, onTestFinished } from "vitest";
import { createTestBackend, type TestUser } from "../../core/tests/api";

/** A view of web pages that its owner made public, with one page and two notes. */
async function createPublicView() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const other = await backend.createUser();
  const created = await backend.callFunction<{ view: { id: string } }>(
    "create-view",
    {
      as: owner,
      body: {
        title: "Web pages",
        scope: {
          version: 1,
          expression: { type: "contentType", contentType: "web" },
          defaults: { includeNotes: true },
        },
      },
    },
  );
  expect(created.status).toBe(200);
  const viewId = created.body.view.id;
  const pageId = crypto.randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, $3::jsonb)`,
    [pageId, owner.id, JSON.stringify({ title: "The Memex" })],
  );
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id)
     values ($1, $2) on conflict do nothing`,
    [owner.id, pageId],
  );
  for (const note of ["Read this again", "Private thought"]) {
    const added = await backend.callFunction<{ entity: { id: string } }>(
      "add-note-to-content",
      { as: owner, body: { content_id: pageId, note } },
    );
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    if (note === "Private thought") {
      await backend.db.query(
        `update public.content_entities
            set metadata = metadata || '{"private": true}' where id = $1`,
        [added.body.entity.id],
      );
    }
  }
  const setPublic = async (isPublic: boolean) => {
    const { error } = await owner.client.rpc("set_view_public", {
      p_view_id: viewId,
      p_is_public: isPublic,
    });
    expect(error).toBeNull();
  };
  await setPublic(true);

  const search = async (as?: TestUser) => {
    const response = await fetch(
      `${backend.stack.functionsUrl}/stream-search`,
      {
        method: "POST",
        headers: {
          "x-memex-key": backend.stack.publishableKey,
          "content-type": "application/json",
          ...(as ? { authorization: `Bearer ${as.accessToken}` } : {}),
        },
        body: JSON.stringify({ viewIds: [viewId], includeNotes: true }),
      },
    );
    return { status: response.status, text: await response.text() };
  };
  return { backend, owner, other, viewId, pageId, setPublic, search };
}

it("opens a public view for a signed-in person as for a visitor", async () => {
  const { backend, other, viewId, pageId, search } = await createPublicView();

  const getView = (as?: TestUser) =>
    backend.callFunction("get-view", { as, body: { viewId } });
  const visitorView = await getView();
  expect(visitorView.status).toBe(200);
  expect(await getView(other)).toEqual(visitorView);

  const executeSearch = async (as?: TestUser) => {
    const { status, body } = await backend.callFunction("execute-view-search", {
      as,
      body: { viewId },
    });
    return { status, text: JSON.stringify(body) };
  };
  for (const read of [executeSearch, search]) {
    for (const reader of [undefined, other]) {
      const { status, text } = await read(reader);
      expect(status, text).toBe(200);
      expect(text).toContain(pageId);
      expect(text).toContain("Read this again");
      expect(text).not.toContain("Private thought");
    }
  }
});

it("lets a signed-in person only read a public view, and only while it is public", async () => {
  const { backend, other, viewId, pageId, setPublic, search } =
    await createPublicView();
  const call = (name: string, body: object) =>
    backend.callFunction(name, { as: other, body });
  expect((await search(other)).status).toBe(200);

  for (const [name, body] of [
    ["update-view", { viewId, title: "Taken over" }],
    ["delete-view", { viewId }],
    ["share-view", { viewId, accessMode: "public_link" }],
    ["add-content-to-view", { viewId, contentEntityId: pageId }],
    ["remove-content-from-view", { viewId, contentEntityId: pageId }],
    // A search of the account's own scope would leave the view out silently.
    ["search-content", { viewIds: [viewId] }],
  ] as const) {
    const { status } = await call(name, body);
    expect({ name, refused: status >= 400 }).toEqual({ name, refused: true });
  }
  const { rows } = await backend.db.query(
    `select v.title, count(g.id)::int as grants
       from public.views v
       join public.shared_resources r on r.view_id = v.id
       left join public.shared_resource_grants g on g.shared_resource_id = r.id
      where v.id = $1 group by v.id`,
    [viewId],
  );
  expect(rows).toEqual([{ title: "Web pages", grants: 0 }]);

  await setPublic(false);
  await backend.waitFor(async () => (await search(other)).status >= 400, {
    description: "the search to be refused",
    timeoutMs: 10_000,
  });
  expect((await call("get-view", { viewId })).status).toBeGreaterThan(399);
});
