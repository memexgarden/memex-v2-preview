import { Effect } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SearchStorage } from "./search-storage";
import { testSearchDatabase } from "../utils/test-search-database";

const { createTestSearchDatabase, runSearchStorage } = testSearchDatabase(
  (db, directQueries) => new SearchStorage({ db, directQueries }),
);

const PAGE = "11111111-1111-4111-8111-111111111111";
const NOTE = "22222222-2222-4222-8222-222222222222";
const SHARED = "33333333-3333-4333-8333-333333333333";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("search pages", () => {
  const page = {
    id: PAGE,
    type: "web",
    title: "Sourdough",
    url: "https://a.test",
  };
  const note = { id: NOTE, type: "note", text: "Feed it daily" };
  const references = {
    reference_relationships: [
      { relationshipType: "reference", sourceId: NOTE, targetId: PAGE },
    ],
    referenced_entity_payloads: [note, page],
  };

  test("maps browse tags and splits a long ID list", async () => {
    const row = {
      id: "tag-1",
      name: "Baking",
      user_id: "user-1",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
      special_type: null,
      tag_type: null,
      hidden: null,
      external_id: null,
      avatar_path: null,
    };
    const { requests, result } = await runSearchStorage(
      { user_tags: [row] },
      (storage) => storage.getBrowseTags(["tag-1"]),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET user_tags?select=id,name,user_id,created_at,updated_at,special_type,tag_type,hidden,external_id,avatar_path&id=in.(tag-1)",
        },
      ]
    `);
    expect(result).toMatchObject([
      { id: "tag-1", name: "Baking", created_at: 1767225600000, hidden: false },
    ]);
  });

  test("reads the notes of browsed pages without the pages", async () => {
    const { requests, result } = await runSearchStorage(
      { memex_library_browse_references: [{ result_id: PAGE, ...references }] },
      (storage) =>
        storage.getBrowseReferences(
          "user-1",
          [PAGE],
          { personal: true },
          {
            excludeFields: ["text"],
          },
        ),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "p_include_notes": {
              "personal": true,
            },
            "p_page_ids": [
              "11111111-1111-4111-8111-111111111111",
            ],
            "p_user_id": "user-1",
          },
          "request": "POST memex_library_browse_references",
        },
      ]
    `);
    expect(result).toMatchInlineSnapshot(`
      {
        "referencedEntities": [
          {
            "id": "22222222-2222-4222-8222-222222222222",
            "type": "note",
          },
        ],
        "referencesByResultId": {
          "11111111-1111-4111-8111-111111111111": {
            "contentEntityIds": [
              {
                "entityType": "note",
                "id": "22222222-2222-4222-8222-222222222222",
              },
            ],
            "tagIds": [],
          },
        },
      }
    `);
  });

  test("keys social backlinks by the result of each target", async () => {
    const { requests, result } = await runSearchStorage(
      { memex_search_social_backlinks: [{ target_id: PAGE, ...references }] },
      (storage) =>
        storage.getSocialBacklinks("user-1", new Map([[PAGE, "result-1"]])),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "p_target_ids": [
              "11111111-1111-4111-8111-111111111111",
            ],
            "p_user_id": "user-1",
          },
          "request": "POST memex_search_social_backlinks",
        },
      ]
    `);
    expect(result).toMatchObject({
      referencesByContentEntityId: {
        "result-1": { contentEntityIds: [{ id: NOTE, entityType: "note" }] },
      },
    });
  });

  test("returns ranked pages in the given order with their tags", async () => {
    const answers = {
      get_content_entities: [{ payload: note }, { payload: page }],
      get_accessible_content_entity_tags: [
        {
          content_entity_id: PAGE,
          tag_ids: ["tag-1"],
          tag_ratings: { "tag-1": 3 },
        },
      ],
    };
    const { requests, result } = await runSearchStorage(answers, (storage) =>
      Effect.runPromise(
        storage.getRankedPageEntities(
          "user-1",
          [PAGE, "not-a-uuid", SHARED, NOTE, PAGE],
          false,
        ),
      ),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "p_content_types": [],
            "p_entity_ids": [
              "11111111-1111-4111-8111-111111111111",
              "33333333-3333-4333-8333-333333333333",
              "22222222-2222-4222-8222-222222222222",
            ],
            "p_include_selectors": false,
            "p_user_id": "user-1",
          },
          "request": "POST get_content_entities",
        },
        {
          "body": {
            "p_content_entity_ids": [
              "11111111-1111-4111-8111-111111111111",
              "33333333-3333-4333-8333-333333333333",
              "22222222-2222-4222-8222-222222222222",
            ],
            "p_user_id": "user-1",
          },
          "request": "POST get_accessible_content_entity_tags",
        },
      ]
    `);
    expect(result).toMatchObject([
      { id: PAGE, tag_ids: ["tag-1"], tag_ratings: { "tag-1": 3 } },
      { id: NOTE, tag_ids: [], tag_ratings: {} },
      { id: PAGE },
    ]);
    const compact = await runSearchStorage(
      { get_content_entities_search_hydration: [{ payload: page }] },
      (storage) =>
        Effect.runPromise(
          storage.getRankedPageEntities("user-1", [PAGE], true),
        ),
    );
    expect(compact.result).toMatchObject([{ id: PAGE, title: "Sourdough" }]);
    const none = await runSearchStorage({}, (storage) =>
      Effect.runPromise(
        storage.getRankedPageEntities("user-1", ["not-a-uuid"], true),
      ),
    );
    expect(none).toEqual({ requests: [], result: [] });
  });

  test("reads ranked pages through the direct connection when it is set", async () => {
    vi.stubEnv("MEMEX_DIRECT_DATABASE_URL", "postgres://database.test/memex");
    const direct = vi.fn(() => Effect.succeed([{ payload: page }]));
    const { storage, requests } = createTestSearchDatabase(
      {},
      { callGetContentEntitiesSearchHydrationDirect: direct as never },
    );
    await expect(
      Effect.runPromise(storage.getRankedPageEntities("user-1", [PAGE], true)),
    ).resolves.toMatchObject([{ id: PAGE }]);
    expect(direct).toHaveBeenCalledExactlyOnceWith(
      {
        p_user_id: "user-1",
        p_entity_ids: [PAGE],
        p_content_types: [],
        p_include_selectors: false,
      },
      { role: "service_role" },
    );
    expect(requests.map(({ request }) => request)).toEqual([
      "POST get_accessible_content_entity_tags",
    ]);
  });
});

describe("search caches", () => {
  test("reads and writes a query rewrite", async () => {
    const { requests, result } = await runSearchStorage(
      {
        search_rewrite_cache: [
          { rewrite_result: { a: 1 }, expires_at: "2026-02-01" },
        ],
      },
      async (storage) => {
        await storage.upsertRewriteCacheEntry({
          userId: "user-1",
          cacheKey: "key",
          normalizedQuery: "sourdough",
          searchMode: "hybrid",
          plannerContext: { mode: "hybrid" },
          pipelineFingerprint: "v1",
          rewriteResult: { a: 1 },
          expiresAt: "2026-02-01",
          nowIso: "2026-01-01",
        });
        return storage.getValidRewriteCacheEntry({
          userId: "user-1",
          cacheKey: "key",
          nowIso: "2026-01-01",
        });
      },
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "cache_key": "key",
            "expires_at": "2026-02-01",
            "last_used_at": "2026-01-01",
            "normalized_query": "sourdough",
            "pipeline_fingerprint": "v1",
            "planner_context": {
              "mode": "hybrid",
            },
            "rewrite_result": {
              "a": 1,
            },
            "search_mode": "hybrid",
            "updated_at": "2026-01-01",
            "user_id": "user-1",
          },
          "request": "POST search_rewrite_cache?on_conflict=user_id,cache_key",
        },
        {
          "request": "GET search_rewrite_cache?select=rewrite_result,expires_at&user_id=eq.user-1&cache_key=eq.key&expires_at=gt.2026-01-01",
        },
      ]
    `);
    expect(result).toEqual({
      rewrite_result: { a: 1 },
      expires_at: "2026-02-01",
    });
  });

  test("reads and writes a query embedding", async () => {
    const key = { userId: "user-1", model: "model", queryHash: "hash" };
    const read = (embedding: unknown) =>
      runSearchStorage(
        { search_query_embeddings: [{ embedding }] },
        (storage) =>
          storage.getSearchQueryEmbedding({ ...key, nowIso: "2026-01-01" }),
      );
    const { requests, result } = await read([0.5, 1]);
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET search_query_embeddings?select=embedding&user_id=eq.user-1&model=eq.model&query_hash=eq.hash&expires_at=gt.2026-01-01",
        },
      ]
    `);
    expect(result).toEqual([0.5, 1]);
    expect((await read(["0.5"])).result).toBeUndefined();

    const written = await runSearchStorage({}, (storage) =>
      storage.upsertSearchQueryEmbedding({
        ...key,
        embedding: [0.5, 1],
        expiresAt: "2026-02-01",
        nowIso: "2026-01-01",
      }),
    );
    expect(written.requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "embedding": [
              0.5,
              1,
            ],
            "expires_at": "2026-02-01",
            "last_used_at": "2026-01-01",
            "model": "model",
            "query_hash": "hash",
            "user_id": "user-1",
          },
          "request": "POST search_query_embeddings?on_conflict=user_id,model,query_hash",
        },
      ]
    `);
  });

  test("reads the library change marker of a user", async () => {
    const read = (rows: unknown[]) =>
      runSearchStorage({ user_library_versions: rows }, (storage) =>
        storage.getUserLibraryChangeMarker("user-1"),
      );
    const { requests, result } = await read([{ library_version: 7 }]);
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET user_library_versions?select=library_version&user_id=eq.user-1",
        },
      ]
    `);
    expect(result).toBe("7");
    expect((await read([])).result).toBe("0");
  });
});

describe("Qdrant index state", () => {
  test("reads the revision and the users of a content entity", async () => {
    const queue = { qdrant_search_sync_queue: [{ revision: 7 }] };
    const { requests, result } = await runSearchStorage(
      {
        ...queue,
        qdrant_search_content_user_ids: { rpc: ["b", null, "a", "b"] },
      },
      async (storage) => {
        await storage.markQdrantSearchContentIndexed({
          contentId: PAGE,
          revision: 7,
        });
        return [
          await storage.getQdrantContentRevision(PAGE),
          await storage.findQdrantContentRevision(PAGE),
          await storage.getQdrantContentUserIds(PAGE),
        ];
      },
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "p_content_id": "11111111-1111-4111-8111-111111111111",
            "p_revision": 7,
          },
          "request": "POST mark_qdrant_search_content_indexed",
        },
        {
          "request": "GET qdrant_search_sync_queue?select=revision&content_id=eq.11111111-1111-4111-8111-111111111111",
        },
        {
          "request": "GET qdrant_search_sync_queue?select=revision&content_id=eq.11111111-1111-4111-8111-111111111111",
        },
        {
          "body": {
            "p_content_id": "11111111-1111-4111-8111-111111111111",
          },
          "request": "POST qdrant_search_content_user_ids",
        },
      ]
    `);
    expect(result).toEqual([7, 7, ["a", "b"]]);

    const { storage } = createTestSearchDatabase();
    await expect(storage.findQdrantContentRevision(PAGE)).resolves.toBeNull();
    await expect(storage.getQdrantContentRevision(PAGE)).rejects.toMatchObject({
      code: "PGRST116",
    });
  });

  test("lists all owned and saved content of a user", async () => {
    const { requests, result } = await runSearchStorage(
      {
        content_entities: Array.from({ length: 1001 }, (_, index) => ({
          id: `owned-${index}`,
        })),
        user_content_entities: [
          { content_id: "saved" },
          { content_id: "saved" },
          { content_id: "" },
        ],
      },
      (storage) => storage.listUserSearchIndexTargets("user-1"),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET content_entities?select=id&user_id=eq.user-1&order=id.asc&offset=0&limit=1000",
        },
        {
          "request": "GET content_entities?select=id&user_id=eq.user-1&order=id.asc&offset=1000&limit=1000",
        },
        {
          "request": "GET user_content_entities?select=content_id&user_id=eq.user-1&order=id.asc&offset=0&limit=1000",
        },
      ]
    `);
    const targets = result as Awaited<
      ReturnType<SearchStorage["listUserSearchIndexTargets"]>
    >;
    expect(targets.ownedContentIds).toHaveLength(1001);
    expect(targets.libraryContentIds).toEqual(["saved"]);
  });

  test("checks the invalidation triggers and the connection", async () => {
    const { storage } = createTestSearchDatabase();
    const query = vi.fn(async (_sql: string) => ({ rows: [{ ready: true }] }));
    await expect(storage.libraryInvalidationTriggersReady(query)).resolves.toBe(
      true,
    );
    await storage.probeLibraryInvalidationConnection(query);
    expect(query.mock.calls[0][0]).toContain("pg_trigger");
    expect(query.mock.calls[1][0]).toBe("SELECT 1");
  });
});

describe("search database warm-up", () => {
  test("sends one empty read and stops with the caller", async () => {
    const { storage, requests } = createTestSearchDatabase();
    await storage.warmConnection();
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "HEAD qdrant_search_sync_settings?select=id&limit=0",
        },
      ]
    `);
    await expect(storage.warmConnection({ timeoutMs: 0 })).rejects.toThrow(
      "Search database warm-up timeout must be a positive integer",
    );
    await expect(
      storage.warmConnection({ signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ message: expect.stringContaining("abort") });
  });
});
