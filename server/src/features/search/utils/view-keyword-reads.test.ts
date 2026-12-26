import { DEFAULT_SEARCH_FILTERS } from "@app/common/features/search/utils/search-constants";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import type { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import annaKarenina from "../../books/services/testing/fixtures/openlibrary-query-anna-karenina.json";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { startGatedProxy } from "../../named-entities/utils/test-named-entity-library";
import { SearchViewKeywordsStorage } from "../storage/search-view-keywords-storage";

const { text: postText } = loadFacebookTomBilyeuPostFixture().expected;

type Reader = { userId?: string; signal?: AbortSignal };

/**
 * A library with a recorded post that names Quest Nutrition, a tagged page and
 * a third page. The saved view finds the post by keyword or the page by tag.
 */
async function createKeywordView() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const proxy = await startGatedProxy(backend);
  pointBackendCodeAtNamespace(backend);
  Object.assign(process.env, {
    MEMEX_API_URL: proxy.origin,
    MEMEX_PUBLIC_ORIGIN: proxy.origin,
    MEMEX_PUBLIC_API_URL: proxy.origin,
    QDRANT_URL: proxy.origin,
  });
  const depsOf = ({
    userId = user.id,
    signal,
  }: Reader = {}): FunctionHandlerDeps => ({
    ...setupDatabaseDeps({ services: createTestBackendServices() }),
    userId,
    request: new Request(proxy.origin, { method: "POST", signal }),
    getApiUrl: () => proxy.origin,
  });

  const [post, tagged, other] = Array.from({ length: 3 }, () =>
    crypto.randomUUID(),
  );
  const tagId = crypto.randomUUID();
  for (const [id, type, metadata] of [
    [post, "facebook", { text: postText }],
    [tagged, "web", { title: "Attention Is All You Need" }],
    [other, "web", { title: "The Memex" }],
  ] as const) {
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, $2, $3, $4::jsonb)`,
      [id, type, user.id, JSON.stringify(metadata)],
    );
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id)
       values ($1, $2) on conflict do nothing`,
      [user.id, id],
    );
  }
  const tag = await backend.serviceClient
    .from("user_tags")
    .insert({ id: tagId, user_id: user.id, name: "papers" });
  if (tag.error) throw tag.error;
  const tagging = await backend.serviceClient
    .from("user_content_entity_tags")
    .insert({ user_id: user.id, content_entity_id: tagged, tag_id: tagId });
  if (tagging.error) throw tagging.error;
  const { view } = await runBoundaryEffect(
    depsOf().viewsWorkflow.createView(
      {
        title: "Food and papers",
        scope: {
          version: 1,
          expression: {
            type: "group",
            operator: "OR",
            children: [
              { type: "query", text: "quest nutrition" },
              { type: "tag", tagId },
            ],
          },
        },
      },
      user.id,
    ),
  );

  const { searchQdrant } = depsOf().storage;
  if (!searchQdrant) throw new Error("Qdrant is not configured");
  await runBoundaryEffect(searchQdrant.ensureCollection());
  onTestFinished(() =>
    runBoundaryEffect(searchQdrant.deleteContentPoints(post)),
  );
  await runBoundaryEffect(
    searchQdrant.upsertPoints([
      {
        id: crypto.randomUUID(),
        text: postText,
        payload: { content_id: post, revision: 1, user_ids: [user.id] },
      },
    ]),
  );
  proxy.requests.length = 0;

  const search = async (searchMode: "lexical" | "hybrid", reader?: Reader) => {
    const deps = depsOf(reader);
    const output = await deps.searchWorkflow.searchContentApi(
      { query: "", viewIds: [view.id], searchMode, raw: true, limit: 10 },
      deps,
    );
    return output as { results: { id: string }[]; error?: string };
  };
  return { ...proxy, backend, depsOf, search, view, post, tagged, other };
}

it.each(["lexical", "hybrid"] as const)(
  "finds the pages of a keyword view in a %s search",
  async (searchMode) => {
    const library = await createKeywordView();
    const output = await library.search(searchMode);
    expect(output.error).toBeUndefined();
    expect(output.results.map(({ id }) => id).sort()).toEqual(
      [library.post, library.tagged].sort(),
    );
  },
);

it("tells for one page whether it is in the keyword view", async () => {
  const { depsOf, view, post, tagged, other } = await createKeywordView();
  const matches = (contentEntityId: string) =>
    depsOf().searchWorkflow.resolveViewExpressionContentEntityIds({
      viewId: view.id,
      viewOwnerId: view.userId,
      expression: view.scope.expression,
      restrictToContentEntityId: contentEntityId,
    });
  expect(await matches(post)).toEqual([post]);
  expect(await matches(tagged)).toEqual([tagged]);
  expect(await matches(other)).toEqual([]);
  expect(await matches(crypto.randomUUID())).toEqual([]);
});

it("resolves a keyword view of another person only with a grant", async () => {
  const { backend, depsOf, view, post, tagged } = await createKeywordView();
  const guest = await backend.createUser();
  const resolve = () =>
    depsOf().searchWorkflow.resolveSearchFilterViewKeywords({
      userId: guest.id,
      filters: { ...DEFAULT_SEARCH_FILTERS, viewIds: [view.id] },
    });
  expect(await resolve()).toMatchObject({ viewIds: [], contentEntityIds: [] });

  const sharedResourceId = crypto.randomUUID();
  await backend.db.query(
    `insert into public.shared_resources
       (id, owner_user_id, resource_type, view_id, access_mode)
     values ($1, $2, 'view', $3, 'granted')`,
    [sharedResourceId, view.userId, view.id],
  );
  await backend.db.query(
    `insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role)
     values ($1, $2, 'viewer')`,
    [sharedResourceId, guest.id],
  );
  const { contentEntityIds } = await resolve();
  expect(contentEntityIds?.toSorted()).toEqual([post, tagged].sort());
});

it.each([
  ["lexical", "user_content_entities"],
  ["hybrid", "user_content_entities"],
  ["lexical", "groups"],
  ["hybrid", "memex_search_view_expression_content_ids"],
] as const)(
  "stops the %s search at the open %s read when the reader leaves",
  async (searchMode, read) => {
    const library = await createKeywordView();
    library.holdRead(read);
    const controller = new AbortController();
    const search = library.search(searchMode, {
      signal: controller.signal,
    });
    await library.readHeld;
    controller.abort();
    // The proxy never answers, so only the caller can end this read.
    await library.readClosed;
    const started = library.requests.length;
    await search;
    expect(library.requests).toHaveLength(started);
    expect(library.requests).not.toContain("lexical_search_v2");
  },
);

it("reads a library and its tags over all pages and tag batches", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  // The recorded answer lists 1,337 editions and 108 subjects. A page of rows
  // holds 1,000 and a batch of tags holds 50.
  const subjects = [
    ...new Set(annaKarenina.docs.flatMap(({ subject = [] }) => subject)),
  ];
  const tags = subjects.map((name) => ({ id: crypto.randomUUID(), name }));
  const editions = annaKarenina.docs.flatMap(
    ({ title, edition_key, subject }) =>
      edition_key.map((edition) => ({
        id: crypto.randomUUID(),
        metadata: { title, edition },
        tagId: tags.find(({ name }) => name === subject?.[0])?.id,
      })),
  );
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     select id, 'book', $2, metadata
       from jsonb_to_recordset($1::jsonb) as edition (id uuid, metadata jsonb)`,
    [JSON.stringify(editions), user.id],
  );
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id)
     select $2, id from jsonb_to_recordset($1::jsonb) as edition (id uuid)
     on conflict do nothing`,
    [JSON.stringify(editions), user.id],
  );
  await backend.db.query(
    `insert into public.user_tags (id, user_id, name)
     select id, $2, name
       from jsonb_to_recordset($1::jsonb) as tag (id uuid, name text)`,
    [JSON.stringify(tags), user.id],
  );
  await backend.db.query(
    `insert into public.user_content_entity_tags
       (user_id, content_entity_id, tag_id)
     select $2, id, "tagId"
       from jsonb_to_recordset($1::jsonb) as edition (id uuid, "tagId" uuid)
      where "tagId" is not null`,
    [JSON.stringify(editions), user.id],
  );

  const storage = new SearchViewKeywordsStorage({ db: backend.serviceClient });
  const editionById = new Map<string, string>(
    editions.map(({ id, metadata }) => [id, metadata.edition]),
  );
  const editionsOf = async (read: Effect.Effect<string[], unknown>) =>
    (await runBoundaryEffect(read)).map((id) => editionById.get(id)).sort();

  expect(await editionsOf(storage.listUserLibraryContentIds(user.id))).toEqual(
    annaKarenina.docs.flatMap(({ edition_key }) => edition_key).sort(),
  );
  expect(
    await editionsOf(
      storage.listContentIdsByPositiveTagIds(tags.map(({ id }) => id)),
    ),
  ).toEqual(
    annaKarenina.docs
      .flatMap(({ edition_key, subject }) => (subject ? edition_key : []))
      .sort(),
  );
});
