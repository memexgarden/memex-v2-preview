import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import {
  createExternalHttpReplay,
  type ExternalHttpCapture,
} from "../../core/tests/external-http-replay";
import collectionRace from "./test-fixtures/qdrant-collection-race.json";
import { QdrantNamedEntitiesStorage } from "./qdrant-named-entities-storage";

type Reply = { status?: number; body: unknown };
type Request = { method: string; path: string; body?: any };

const activeShard = {
  shard_count: 1,
  local_shards: [{ shard_id: 0, state: "Active" }],
  remote_shards: [],
};

/** A Qdrant server that already holds the collection with every index. */
function createStorage(params: {
  memoryMode?: string;
  collection?: unknown;
  exists?: boolean;
  reply?: (request: Request) => Reply | undefined;
}) {
  const requests: Request[] = [];
  const collection = params.collection ?? {
    config: { params: {} },
    payload_schema: {
      named_entity_id: {},
      normalized_alias: {},
      alias_text: {},
      kind: {},
      extraction_certainty: {},
    },
  };
  const storage = new QdrantNamedEntitiesStorage({
    endpoint: "http://qdrant.test/",
    apiKey: " secret ",
    collection: "aliases",
    memoryMode: params.memoryMode ?? "",
    fetchImpl: async (url, init) => {
      expect(new Headers(init?.headers).get("api-key")).toBe("secret");
      const request: Request = {
        method: init?.method ?? "GET",
        path: String(url).replace("http://qdrant.test/collections/aliases", ""),
        ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
      };
      requests.push(request);
      const reply = params.reply?.(request) ?? {
        body: {
          result:
            request.path === "/exists"
              ? { exists: params.exists ?? true }
              : request.path === "/cluster"
                ? activeShard
                : request.method === "GET"
                  ? collection
                  : {},
        },
      };
      return Response.json(reply.body, { status: reply.status ?? 200 });
    },
  });
  return {
    storage,
    requests,
    /** The requests after the collection check. */
    dataRequests: () =>
      requests.filter(
        ({ method, path }) => method !== "GET" && path.startsWith("/points"),
      ),
  };
}

const alias = (id: string, entity: string, text: string) => ({
  id,
  payload: {
    named_entity_id: entity,
    alias: text,
    normalized_alias: text.toLowerCase(),
  },
});

describe("collection setup", () => {
  test("creates a missing collection on disk with every index", async () => {
    const { storage, requests } = createStorage({
      memoryMode: "disk",
      exists: false,
      collection: {},
    });
    await Effect.runPromise(storage.ensureCollection());
    await Effect.runPromise(storage.ensureCollection());
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /exists",
      "PUT ",
      "GET ",
      "PATCH ",
      ...Array(5).fill("PUT /index?wait=true"),
    ]);
    expect(requests[1]?.body).toEqual({
      sparse_vectors: {
        trigrams: { index: { on_disk: true } },
        lexical: { modifier: "idf", index: { on_disk: true } },
      },
      on_disk_payload: true,
    });
    expect(requests.at(-1)?.body).toEqual({
      field_name: "extraction_certainty",
      field_schema: { type: "keyword", on_disk: true },
    });
  });

  test("changes nothing in a complete collection", async () => {
    const { storage, requests } = createStorage({});
    await Effect.runPromise(storage.ensureCollection());
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /exists",
      "GET /cluster",
      "GET ",
    ]);
  });

  test("rebuilds an index that is in the wrong memory", async () => {
    const { storage, requests } = createStorage({
      collection: {
        payload_schema: {
          named_entity_id: {},
          normalized_alias: {},
          alias_text: {},
          kind: { params: { on_disk: true } },
          extraction_certainty: {},
        },
      },
    });
    await Effect.runPromise(storage.ensureCollection());
    expect(requests.slice(3)).toEqual([
      { method: "DELETE", path: "/index/kind?wait=true" },
      {
        method: "PUT",
        path: "/index?wait=true",
        body: { field_name: "kind", field_schema: "keyword" },
      },
    ]);
  });

  test("uses the collection that another process created first", async () => {
    // The caller that lost the creation, recorded from Qdrant 1.20.2.
    const replay = createExternalHttpReplay(
      collectionRace as ExternalHttpCapture[],
    );
    const storage = new QdrantNamedEntitiesStorage({
      endpoint: "http://127.0.0.1:7683",
      apiKey: "secret",
      collection: "named_entity_aliases",
      memoryMode: "",
      fetchImpl: replay.fetch,
    });
    await Effect.runPromise(storage.ensureCollection());
    await Effect.runPromise(
      storage.upsertAliases([
        {
          id: "0b7e5c1e-6a3e-4a53-9d0b-1f0c4b1f7a01",
          namedEntityId: "5d2f0c9a-2f4b-4a0e-8a53-7c0f5e0d9b02",
          alias: "Qdrant",
          normalizedAlias: "",
          kind: "organization",
          extractionCertainty: "certain",
          isPrimary: true,
        },
      ]),
    );
    expect(await Effect.runPromise(storage.countPoints())).toBe(1);
    replay.assertExhausted();
  });

  test.each([
    ["a creation error other than a conflict", 500, "PUT ", {}],
    [
      "a conflict of a later request",
      409,
      "PUT /index?wait=true",
      { payload_schema: {} },
    ],
  ])("reports %s", async (_name, status, failed, collection) => {
    const { storage, requests } = createStorage({
      exists: false,
      collection,
      reply: ({ method, path }) =>
        `${method} ${path}` === failed
          ? { status, body: { status: { error: "refused" } } }
          : undefined,
    });
    await expect(Effect.runPromise(storage.ensureCollection())).rejects.toThrow(
      `failed (${status}): refused`,
    );
    const last = requests.at(-1)!;
    expect(`${last.method} ${last.path}`).toBe(failed);
  });

  test("ends a request after its time limit", async () => {
    const signals: AbortSignal[] = [];
    const storage = new QdrantNamedEntitiesStorage({
      endpoint: "http://qdrant.test",
      collection: "aliases",
      memoryMode: "",
      timeoutMs: 5,
      fetchImpl: (_url, init) => {
        signals.push(init!.signal!);
        return new Promise(() => {});
      },
    });
    await expect(Effect.runPromise(storage.countPoints())).rejects.toThrow(
      "Qdrant named-entities request GET /collections/aliases/exists failed: This operation was aborted",
    );
    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
  });

  test("refuses an unknown memory mode", async () => {
    const { storage, requests } = createStorage({ memoryMode: "tape" });
    await expect(Effect.runPromise(storage.ensureCollection())).rejects.toThrow(
      'Invalid MEMEX_PERF_QDRANT_MEMORY_MODE "tape"',
    );
    expect(requests).toEqual([]);
  });
});

test("stores an alias with its normalized trigrams", async () => {
  const { storage, dataRequests } = createStorage({});
  await Effect.runPromise(
    storage.upsertAliases([
      {
        id: "a1",
        namedEntityId: "e1",
        alias: "Ada",
        normalizedAlias: "",
        kind: "person",
        extractionCertainty: "certain",
        isPrimary: true,
      },
    ]),
  );
  const [{ body }] = dataRequests();
  // "ada" has the four trigrams "  a", " ad", "ada" and "da ".
  expect(body.points[0].vector.trigrams.values).toEqual([0.5, 0.5, 0.5, 0.5]);
  expect(body.points[0]).toMatchObject({
    id: "a1",
    vector: { lexical: { text: "ada", model: "qdrant/bm25" } },
    payload: {
      named_entity_id: "e1",
      alias: "Ada",
      normalized_alias: "ada",
      alias_text: "ada",
      kind: "person",
      extraction_certainty: "certain",
      is_primary: true,
    },
  });
});

test("deletes unique ids and skips an empty list", async () => {
  const { storage, requests, dataRequests } = createStorage({});
  await Effect.runPromise(storage.deleteByAliasIds(["", ""]));
  await Effect.runPromise(storage.deleteByNamedEntityIds([]));
  expect(requests).toEqual([]);

  await Effect.runPromise(storage.deleteByAliasIds(["a1", "a1", "a2"]));
  await Effect.runPromise(storage.deleteByNamedEntityIds(["e1", "e1"]));
  expect(dataRequests().map(({ body }) => body)).toEqual([
    { points: ["a1", "a2"] },
    { filter: { must: [{ key: "named_entity_id", match: { any: ["e1"] } }] } },
  ]);
});

describe("mention matching", () => {
  test("asks for exact, prefix and fuzzy matches of the permitted entities", async () => {
    const { storage, dataRequests } = createStorage({
      reply: ({ path }) =>
        path === "/points/query/batch" ? { body: { result: [] } } : undefined,
    });
    await Effect.runPromise(
      storage.matchQueryMentions({
        mentions: [
          { key: "m1", text: "Ada Lovelace", kind: "person" },
          { key: "m2", text: "AI", kind: "other" },
        ],
        permittedEntityIds: ["e1", "e1", "e2"],
      }),
    );
    const [{ body }] = dataRequests();
    const scope = [
      { key: "named_entity_id", match: { any: ["e1", "e2"] } },
      { key: "extraction_certainty", match: { except: ["unlikely"] } },
    ];
    const person = { key: "kind", match: { value: "person" } };
    expect(body.searches).toEqual([
      {
        filter: {
          must: [
            ...scope,
            person,
            {
              should: [
                { key: "normalized_alias", match: { value: "ada lovelace" } },
                { key: "alias_text", match: { text: "ada lovelace" } },
              ],
            },
          ],
        },
        limit: 64,
        with_payload: true,
      },
      {
        query: expect.objectContaining({ indices: expect.any(Array) }),
        using: "trigrams",
        filter: { must: [...scope, person] },
        score_threshold: 0.6,
        limit: 64,
        with_payload: true,
      },
      {
        filter: {
          must: [
            ...scope,
            {
              should: [{ key: "normalized_alias", match: { value: "ai" } }],
            },
          ],
        },
        limit: 64,
        with_payload: true,
      },
    ]);
  });

  test("ranks exact before prefix before fuzzy and keeps the best alias", async () => {
    const { storage } = createStorage({
      reply: ({ path }) =>
        path === "/points/query/batch"
          ? {
              body: {
                result: [
                  {
                    points: [
                      alias("1", "prefix", "Lovelace Family"),
                      alias("2", "exact", "Lovelace Family"),
                      alias("3", "exact", "Lovelace"),
                    ],
                  },
                  {
                    points: [
                      alias("4", "fuzzy", "Lovelac"),
                      alias("5", "unrelated", "Lorentz"),
                      { id: "6" },
                    ],
                  },
                ],
              },
            }
          : undefined,
    });
    const matches = await Effect.runPromise(
      storage.matchQueryMentions({
        mentions: [{ key: "m1", text: "Lovelace" }],
        permittedEntityIds: ["e1"],
        maxCandidatesPerMention: 3,
      }),
    );
    expect(
      matches.map(({ namedEntityId, matchedAlias, matchMethod }) => [
        namedEntityId,
        matchedAlias,
        matchMethod,
      ]),
    ).toEqual([
      ["exact", "Lovelace", "exact"],
      ["prefix", "Lovelace Family", "prefix"],
      ["fuzzy", "Lovelac", "fuzzy"],
    ]);
    expect(matches[0]?.similarity).toBe(1);
    // Seven of the ten trigrams in "lovelac" and "lovelace" are common.
    expect(matches[2]?.similarity).toBeCloseTo(7 / 10);
  });

  test("limits the candidates of one mention", async () => {
    const { storage } = createStorage({
      reply: ({ path }) =>
        path === "/points/query/batch"
          ? {
              body: {
                result: [
                  {
                    points: [alias("1", "b", "Ada B"), alias("2", "a", "Ada")],
                  },
                ],
              },
            }
          : undefined,
    });
    expect(
      await Effect.runPromise(
        storage.matchQueryMentions({
          mentions: [{ key: "m1", text: "Ada" }],
          permittedEntityIds: ["a", "b"],
          maxCandidatesPerMention: 1,
        }),
      ),
    ).toMatchObject([{ namedEntityId: "a" }]);
  });

  test("sends nothing without permitted entities or text", async () => {
    const { storage, requests } = createStorage({});
    const mentions = [{ key: "m1", text: "Ada" }];
    expect(
      await Effect.runPromise(
        storage.matchQueryMentions({ mentions, permittedEntityIds: [""] }),
      ),
    ).toEqual([]);
    expect(
      await Effect.runPromise(
        storage.matchQueryMentions({
          mentions: [{ key: "m1", text: " " }],
          permittedEntityIds: ["e1"],
        }),
      ),
    ).toEqual([]);
    expect(requests).toEqual([]);
  });
});

test("filters by prefix and by close spelling", async () => {
  const { storage, dataRequests } = createStorage({
    reply: ({ path }) =>
      path === "/points/query/batch"
        ? {
            body: {
              result: [
                { points: [alias("1", "prefix", "Countess Lovelace")] },
                {
                  points: [
                    alias("2", "close", "Lovelac"),
                    alias("3", "far", "Lorentz"),
                  ],
                },
              ],
            },
          }
        : undefined,
  });
  expect(
    await Effect.runPromise(
      storage.matchFilterQuery({
        query: "Lovelace",
        permittedEntityIds: ["e1"],
        limit: 10,
      }),
    ),
  ).toEqual(["prefix", "close"]);
  const [{ body }] = dataRequests();
  expect(body.searches).toMatchObject([
    { limit: 50 },
    { limit: 50, using: "trigrams", score_threshold: 0.6 },
  ]);
  expect(body.searches[0].filter.must.at(-1)).toEqual({
    should: [
      { key: "normalized_alias", match: { value: "lovelace" } },
      { key: "alias_text", match: { text: "lovelace" } },
    ],
  });
});

test("reads payloads, pages and counts", async () => {
  const { storage, dataRequests } = createStorage({
    reply: ({ path }) => {
      if (path === "/points") {
        return { body: { result: [alias("a1", "e1", "Ada"), { id: "a2" }] } };
      }
      if (path === "/points/scroll") {
        return {
          body: {
            result: {
              points: [{ id: "a1" }, { id: 7 }],
              next_page_offset: "a9",
            },
          },
        };
      }
      return path === "/points/count"
        ? { body: { result: { count: 3 } } }
        : undefined;
    },
  });
  const payloads = await Effect.runPromise(
    storage.retrieveAliasPayloads(["a1", "a2", "a1"]),
  );
  expect([...payloads.keys()]).toEqual(["a1"]);
  expect(
    await Effect.runPromise(storage.scrollAliasIds({ offset: "a0", limit: 2 })),
  ).toEqual({
    ids: ["a1"],
    nextOffset: "a9",
  });
  expect(await Effect.runPromise(storage.countPoints())).toBe(3);
  expect(dataRequests().map(({ body }) => body)).toEqual([
    { ids: ["a1", "a2"], with_payload: true, with_vector: false },
    { limit: 2, with_payload: false, with_vector: false, offset: "a0" },
    { exact: true },
  ]);
});

test("reports the error text of Qdrant", async () => {
  const { storage } = createStorage({
    reply: ({ path }) =>
      path === "/points/count"
        ? { status: 500, body: { status: { error: "disk full" } } }
        : undefined,
  });
  await expect(Effect.runPromise(storage.countPoints())).rejects.toThrow(
    "Qdrant named-entities POST /collections/aliases/points/count failed (500): disk full",
  );
});
