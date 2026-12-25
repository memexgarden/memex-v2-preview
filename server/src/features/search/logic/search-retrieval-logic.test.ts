import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PostgrestSearchService } from "../services/postgrest-search-service";
import { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import type { SearchRetrievalInput, SearchRetrievalTiming } from "./types";
import type { QdrantPoint } from "../types";
import { testQdrantHttp } from "../utils/test-qdrant-http";
import { answerFromPoints, testVector } from "../utils/test-qdrant-library";
import { buildQdrantSearchScopeKey } from "../utils/qdrant-scope-key";
import { SearchRetrievalLogic } from "./search-retrieval-logic";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";

const createTestQdrantHttp = testQdrantHttp(
  (config) => new QdrantSearchStorage(config),
);

const uuid = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const USER = uuid(9001);
const OTHER_USER = uuid(9002);
const documentId = (index: number) => uuid(1000 + index);

/** Chunk `index` of document `document`. */
const chunk = (
  index: number,
  document: number,
  text: string,
  options: { dense?: number[]; type?: string; user?: string } = {},
): QdrantPoint => ({
  id: uuid(index),
  dense: options.dense ? testVector(...options.dense) : null,
  text,
  payload: {
    content_id: documentId(document),
    revision: 1,
    chunk_type: options.type ?? "text",
    user_ids: [options.user ?? USER],
  },
});

const LIBRARY = [
  chunk(1, 1, "Rye bread with a sourdough starter", { dense: [1, 0, 0] }),
  chunk(2, 1, "How to store bread", { dense: [0.6, 0.8, 0], type: "title" }),
  chunk(3, 2, "Wheat bread", { dense: [0.8, 0.6, 0] }),
  chunk(4, 3, "A guide to bicycles", { dense: [0, 1, 0] }),
  chunk(5, 4, "Rye bread of another person", {
    dense: [1, 0, 0],
    user: OTHER_USER,
  }),
];

type Rpc = { rpcName: string; payload: Record<string, unknown> };

/**
 * The retrieval over a library in memory. Postgres is out of the test: it
 * records each call, and returns one row for each document it received.
 */
function createSearch({
  points = LIBRARY,
  directUserScopeEnabled = true,
  scope,
  compose,
  service,
}: {
  points?: QdrantPoint[];
  directUserScopeEnabled?: boolean;
  scope?: { content_ids: string[]; named_entity_content_ids: string[] };
  compose?: (documents: string[]) => unknown;
  /** Replaces the recorded calls. */
  service?: PostgrestSearchService;
} = {}) {
  const http = createTestQdrantHttp(answerFromPoints(points));
  const calls: Rpc[] = [];
  const documentOf = new Map(
    points.map((point) => [point.id, point.payload.content_id]),
  );
  const executeSearchRpc = async ({ rpcName, payload }: Rpc) => {
    calls.push({ rpcName, payload });
    if (rpcName === "qdrant_search_content_scope_v1") return scope;
    const ranking = payload.p_ranking_config as
      | {
          internalLexicalChunkScores?: { search_chunk_id: string }[];
          internalVectorChunkScores?: unknown[][];
        }
      | undefined;
    const documents = [
      ...new Set([
        ...(ranking?.internalLexicalChunkScores ?? []).map((row) =>
          documentOf.get(row.search_chunk_id),
        ),
        ...(ranking?.internalVectorChunkScores ?? []).map((row) =>
          documentOf.get(String(row[0])),
        ),
      ]),
    ] as string[];
    return compose
      ? compose(documents)
      : documents.map((id) => ({ content_entity_id: id }));
  };
  const logic = new SearchRetrievalLogic({
    storage: {
      searchQdrant: http.storage,
      search: {
        getSearchChunkTexts: () => {
          throw new Error("The test has no database with texts");
        },
      },
    },
    services: {
      search: service ?? {
        executeSearchRpc: (input) =>
          Effect.promise(() => executeSearchRpc(input)),
      },
    },
    directQueries: {
      callQdrantRerankCandidatesDirect: () => {
        throw new Error("The test has no direct database connection");
      },
    },
    directUserScopeEnabled,
  });
  const search = async (
    payload: Record<string, unknown>,
    options: Partial<SearchRetrievalInput> = {},
  ) => {
    const timings: SearchRetrievalTiming[] = [];
    const { signal, ...rest } = options;
    const result = await runBoundaryEffect(
      logic.execute({
        params: {
          rpcName: "hybrid_search_v2",
          payload: { p_user_id: USER, p_limit: 1, ...payload },
        } as Parameters<typeof logic.execute>[0]["params"],
        context: {
          apiUrl: "https://memex.test",
          apiKey: "key",
          authorizationHeader: "Bearer token",
        },
        configuration: {},
        onTiming: (timing) => timings.push(timing),
        ...rest,
      }),
      { signal },
    );
    return {
      result,
      timing: timings.at(-1),
      ranking: calls.at(-1)?.payload.p_ranking_config as Record<
        string,
        unknown
      >,
    };
  };
  return { search, calls, requests: http.requests };
}

beforeEach(() => {
  // Without an address, the ranking goes through the Search Service.
  vi.stubEnv("MEMEX_DIRECT_DATABASE_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("which documents a search reads", () => {
  test("a search without words reads the database and not Qdrant", async () => {
    const { search, calls, requests } = createSearch({
      compose: () => [{ id: "newest" }],
    });

    const { result, timing } = await search({ p_query_text: "  " });

    expect(result).toEqual([{ id: "newest" }]);
    expect(calls.map((call) => call.rpcName)).toEqual(["hybrid_search_v2"]);
    expect(requests).toEqual([]);
    expect(timing).toMatchObject({ backend: "postgres", results: 1 });
  });

  test("a search of the full library reads only the documents of the user", async () => {
    const { search, calls } = createSearch();

    const { result, timing } = await search({
      p_query_text: "rye bread",
      p_query_embedding: testVector(1, 0, 0),
    });

    expect(result).toEqual(
      [1, 2, 3].map((document) => ({
        content_entity_id: documentId(document),
      })),
    );
    expect(calls.map((call) => call.rpcName)).toEqual([
      "qdrant_hybrid_search_v1",
    ]);
    expect(timing).toMatchObject({
      scopeMode: "direct_user_ids",
      scopeMs: 0,
      lexicalCandidates: 3,
      vectorCandidates: 4,
      results: 3,
    });
  });

  test("a search with a filter reads the documents that the database allows", async () => {
    const { search, calls } = createSearch({
      scope: { content_ids: [documentId(2)], named_entity_content_ids: [] },
    });

    const { result } = await search({
      p_query_text: "bread",
      p_tag_ids: [uuid(70)],
    });

    expect(result).toEqual([{ content_entity_id: documentId(2) }]);
    expect(calls.map((call) => call.rpcName)).toEqual([
      "qdrant_search_content_scope_v1",
      "qdrant_hybrid_search_v1",
    ]);
  });

  test("a filter without documents ends the search", async () => {
    const { search, requests } = createSearch({
      scope: { content_ids: [], named_entity_content_ids: [] },
    });

    const { result, timing } = await search({
      p_query_text: "bread",
      p_tag_ids: [uuid(70)],
    });

    expect(result).toEqual([]);
    expect(requests).toEqual([]);
    expect(timing).toMatchObject({ results: 0, candidateLimit: 0 });
  });

  test("an early scope is used only when it has the same filters", async () => {
    const { search, calls } = createSearch({
      scope: { content_ids: [documentId(2)], named_entity_content_ids: [] },
    });
    const payload = {
      p_user_id: USER,
      p_query_text: "bread",
      p_tag_ids: [uuid(70)],
    };
    const early = (key: Record<string, unknown>) => ({
      scopeKey: buildQdrantSearchScopeKey(key),
      resolve: async () => ({
        mode: "postgres_content_ids" as const,
        contentIds: [documentId(1)],
        namedEntityContentIds: [],
        filter: {
          must: [{ key: "content_id", match: { any: [documentId(1)] } }],
        },
      }),
    });

    const same = await search(payload, { preResolvedScope: early(payload) });
    expect(same.result).toEqual([{ content_entity_id: documentId(1) }]);
    expect(calls).toHaveLength(1);

    const other = await search(payload, {
      preResolvedScope: early({ ...payload, p_tag_ids: [uuid(71)] }),
    });
    expect(other.result).toEqual([{ content_entity_id: documentId(2) }]);
  });

  test("the key of a scope depends on its filters and not on their order", () => {
    const key = buildQdrantSearchScopeKey({
      p_user_id: USER,
      p_scope_expression: { type: "not", child: { type: "a", id: "b" } },
      p_ranking_config: { siteDomains: ["memex.garden"], fts: 1 },
    });

    expect(
      buildQdrantSearchScopeKey({
        p_ranking_config: { fts: 2, siteDomains: ["memex.garden"] },
        p_scope_expression: { child: { id: "b", type: "a" }, type: "not" },
        p_tag_match_strategy: "AND",
        p_user_id: USER,
        p_query_text: "words are not a filter",
      }),
    ).toBe(key);
    expect(
      buildQdrantSearchScopeKey({
        p_user_id: USER,
        p_scope_expression: { type: "not", child: { type: "a", id: "b" } },
        p_ranking_config: { siteDomains: ["example.com"] },
      }),
    ).not.toBe(key);
  });

  test("a cancelled search does not start", async () => {
    const { search, calls, requests } = createSearch();

    await expect(
      search({ p_query_text: "bread" }, { signal: AbortSignal.abort() }),
    ).rejects.toBeInstanceOf(RequestCancelledError);
    expect([...calls, ...requests]).toEqual([]);
  });

  test.each([
    { step: "the list of a search without words", payload: {} },
    {
      step: "the scope",
      payload: { p_query_text: "bread" },
      directUserScopeEnabled: false,
    },
    { step: "the ranking", payload: { p_query_text: "bread" } },
  ])(
    "a search that stops ends the request for $step",
    async ({ payload, directUserScopeEnabled }) => {
      const signals: Array<AbortSignal | null | undefined> = [];
      const { search } = createSearch({
        directUserScopeEnabled,
        service: new PostgrestSearchService({
          fetch: (_input, init) => {
            signals.push(init?.signal);
            return new Promise<never>((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () =>
                reject(new Error("The request stopped")),
              );
            });
          },
        }),
      });
      const client = new AbortController();
      const outcome = expect(
        search(payload, { signal: client.signal }),
      ).rejects.toBeInstanceOf(RequestCancelledError);
      await vi.waitFor(() => expect(signals).toHaveLength(1));

      client.abort();

      await outcome;
      expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
    },
  );
});

describe("what the database receives to rank", () => {
  test("the best chunks of each document with their scores", async () => {
    const { search } = createSearch();

    const { ranking } = await search({
      p_query_text: "rye bread",
      p_query_embedding: testVector(1, 0, 0),
      p_ranking_config: { vector: { parentChunkCap: 1 } },
    });

    expect(ranking).toMatchObject({
      vector: { parentChunkCap: 1 },
      internalLexicalChunkScores: [
        { search_chunk_id: uuid(1), fts_score: 2 },
        { search_chunk_id: uuid(2), fts_score: 1 },
        { search_chunk_id: uuid(3), fts_score: 1 },
      ],
      internalVectorChunkScores: [
        [uuid(1), "", "default", 1],
        [uuid(3), "", "default", expect.closeTo(0.8)],
        [uuid(2), "", "default", expect.closeTo(0.6)],
        [uuid(4), "", "default", 0],
      ],
      internalCandidatesInScope: true,
      internalPageMembershipCheck: false,
    });
    expect(ranking).not.toHaveProperty("internalCoverageTermChunkIds");
    expect(ranking).not.toHaveProperty(
      "internalNamedEntityStrictChunkRequirements",
    );
  });

  test("the chunks that contain the word of the query", async () => {
    const { search, calls } = createSearch();

    const { ranking } = await search({
      p_query_text: "rye",
      p_scope_expression: {
        type: "not",
        child: { type: "contentType", contentType: "annotation" },
      },
      p_ranking_config: {
        internalOutputMode: "ranking",
        internalMatchQuery: "rye",
        internalPageMembershipCheck: true,
      },
    });

    expect(calls.at(-1)?.rpcName).toBe("qdrant_rerank_candidates_v1");
    expect(ranking).toMatchObject({
      internalCoverageTermChunkIds: [
        { term: "rye", search_chunk_ids: [uuid(1)] },
        { term: "same passage", search_chunk_ids: [uuid(1)] },
      ],
      // The database must apply the excluded type and the page check.
      internalCandidatesInScope: false,
      internalPageMembershipCheck: true,
    });
    // The database does not know the query itself.
    expect(ranking).not.toHaveProperty("internalMatchQuery");
  });

  test("the chunks near a part of the query, with their score for the full query", async () => {
    const { search } = createSearch({
      points: [
        ...Array.from({ length: 3 }, (_, index) =>
          chunk(10 + index, 1, "Rye", { dense: [1, 0.1 * index, 0] }),
        ),
        // The document has better chunks, so the full query does not find it.
        chunk(20, 1, "Bicycles", { dense: [0.1, 0, 1], type: "title" }),
      ],
    });

    const { ranking, timing } = await search({
      p_query_text: "rye",
      p_query_embedding: testVector(1, 0, 0),
      p_anchor_embeddings: [
        { key: " Bicycles ", embedding: testVector(0, 0, 1), weight: 7 },
        { key: "", embedding: testVector(0, 0, 1) },
        { key: "no vector" },
      ],
      p_ranking_config: { vector: { parentChunkCap: 1 } },
    });

    expect(ranking).toMatchObject({
      internalSemanticAnchorChunkIds: [uuid(20)],
      internalSemanticAnchorChunkScores: [
        {
          search_chunk_id: uuid(20),
          anchor_key: "bicycles",
          anchor_kind: "anchor",
          weight: 1,
          semantic_score: expect.closeTo(0.995, 3),
        },
      ],
    });
    expect(ranking.internalVectorChunkScores).toContainEqual([
      uuid(20),
      "",
      "default",
      expect.closeTo(0.0995, 3),
    ]);
    expect(timing?.vectorCandidates).toBe(4);
  });

  test("the words that a chunk about a person must still have", async () => {
    const { search } = createSearch({
      points: [
        chunk(1, 1, "Her bread book", { dense: [1, 0, 0] }),
        chunk(2, 2, "A bread book", { dense: [0.9, 0.1, 0] }),
      ],
      scope: {
        content_ids: [documentId(1), documentId(2)],
        named_entity_content_ids: [documentId(1)],
      },
    });
    const payload = {
      p_query_text: "julia bread",
      p_query_embedding: testVector(1, 0, 0),
      p_anchor_groups: [{ key: "julia", exact_terms: ["Julia"] }, {}],
      p_ranking_config: {
        namedEntityRetrieval: {
          entities: [{ role: "subject", confidence: 0.9 }],
        },
      },
    };

    const strict = await search({ ...payload, p_query_text_match_mode: "AND" });
    expect(strict.ranking.internalNamedEntityStrictChunkRequirements).toEqual([
      {
        search_chunk_id: uuid(1),
        branches: [
          {
            required_anchor_key_groups: [["julia"]],
            forbidden_anchor_keys: [],
          },
        ],
      },
    ]);

    const loose = await search({ ...payload, p_query_text_match_mode: "OR" });
    expect(loose.ranking).not.toHaveProperty(
      "internalNamedEntityStrictChunkRequirements",
    );
  });

  test("keeps strict named-entity requirements for chunks discovered only through a semantic anchor", async () => {
    const { search } = createSearch({
      points: [
        chunk(1, 1, "Her bread book", { dense: [1, 0, 0] }),
        chunk(2, 1, "Her second bread book", { dense: [0.95, 0.05, 0] }),
        chunk(3, 1, "Her bicycles bread chapter", { dense: [0.05, 0, 1] }),
        chunk(4, 2, "Unrelated bread", { dense: [0.9, 0.1, 0] }),
      ],
      scope: {
        content_ids: [documentId(1), documentId(2)],
        named_entity_content_ids: [documentId(1)],
      },
    });

    const strict = await search({
      p_query_text: "julia bread",
      p_query_text_match_mode: "AND",
      p_query_embedding: testVector(1, 0, 0),
      p_anchor_embeddings: [
        { key: "bicycles", embedding: testVector(0, 0, 1), weight: 1 },
      ],
      p_anchor_groups: [{ key: "julia", exact_terms: ["Julia"] }],
      p_ranking_config: {
        internalCandidateLimit: 1,
        namedEntityRetrieval: {
          entities: [{ role: "subject", confidence: 0.9 }],
        },
      },
    });

    expect(
      strict.ranking.internalNamedEntityStrictChunkRequirements,
    ).toContainEqual({
      search_chunk_id: uuid(3),
      branches: [
        {
          required_anchor_key_groups: [["julia"]],
          forbidden_anchor_keys: [],
        },
      ],
    });
  });
});

describe("how many candidates a search reads", () => {
  const manyDocuments = Array.from({ length: 700 }, (_, index) =>
    chunk(index + 1, index + 1, "bread", { dense: [1, index / 100, 0] }),
  );
  const EMBEDDING = testVector(1, 0, 0);

  test("doubles until the page is full", async () => {
    const { search, calls } = createSearch({
      points: manyDocuments,
      // The database drops all documents but the last ones.
      compose: (documents) => documents.slice(600),
    });

    const { result, timing } = await search({
      p_query_embedding: EMBEDDING,
      p_limit: 10,
    });

    expect(calls).toHaveLength(2);
    expect(timing).toMatchObject({
      candidateLimit: 512,
      vectorCandidates: 700,
      moreCandidates: false,
    });
    expect(result).toHaveLength(100);
  });

  test("stays the same when the caller names it", async () => {
    const { search, calls } = createSearch({
      points: manyDocuments,
      compose: () => [],
    });

    const { timing } = await search({
      p_query_embedding: EMBEDDING,
      p_ranking_config: { internalCandidateLimit: 40 },
    });

    expect(calls).toHaveLength(1);
    expect(timing).toMatchObject({ candidateLimit: 40, moreCandidates: true });
  });

  test("stays the same when the last document is below the threshold", async () => {
    const { search, calls } = createSearch({
      points: manyDocuments,
      compose: () => [],
    });

    const { timing } = await search({
      p_query_embedding: EMBEDDING,
      p_relevance_threshold: 0.9,
    });

    expect(calls).toHaveLength(1);
    expect(timing).toMatchObject({
      candidateLimit: 256,
      moreCandidates: false,
    });
  });

  test("is the largest pool for an order by date", async () => {
    const { search } = createSearch();

    const { timing } = await search({
      p_query_text: "bread",
      p_sort_by: "date-desc",
    });

    expect(timing?.candidateLimit).toBe(4000);
  });
});
