import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SearchRetrievalInput } from "../logic/types";
import type { SearchFlowInput } from "../logic/types";
import { prepareSearchRequest } from "./prepare-search-request";
import { buildSearchSessionRequestHash } from "./search-session-request-hash";
import { executePreparedSearch } from "./execute-prepared-search";
import { runSearchFlow, searchContent } from "./search-workflow";
import {
  contentIdOf,
  createSearchWorld,
  embeddingOf,
  testDocuments,
} from "./test-search-world";

type WorldOptions = NonNullable<Parameters<typeof createSearchWorld>[0]>;

const question = "how does sourdough bread rise when the kitchen is cold";
const twoTopics = "sourdough bread and rye flour techniques";
const rewriteOf = (fields: Record<string, unknown>) => ({
  rewriteSearchQuery: async () => ({
    embeddingQuery: "bread rising",
    detectedContentTypes: [],
    ...fields,
  }),
});
const twoPhrases = {
  requiredTerms: ["sourdough", "rye"],
  intentConfidence: "high",
  phraseGroups: [
    { phrase: "sourdough bread", weight: 1 },
    { phrase: "rye flour", weight: 1 },
  ],
};
const failing =
  (message: string, fields = {}) =>
  async () => {
    throw Object.assign(new Error(message), fields);
  };
const debugged: SearchFlowInput = {
  query: question,
  limit: 3,
  debugSearchRetrieval: true,
};
const run = async (
  options: WorldOptions,
  input: SearchFlowInput = debugged,
) => {
  const world = createSearchWorld({ documents: testDocuments(4), ...options });
  const output = await runSearchFlow(input, world.deps());
  return { world, output, debug: output.meta.retrievalDebug };
};

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("the rewrite gives the retrieval its text and its embedding", async () => {
  const { world, output } = await run({
    services: { openRouter: rewriteOf({}) },
  });

  expect(output.meta.searchRewriteStatus).toBe("llm_succeeded");
  const embedded = world.retrievals().at(-1)?.payload;
  expect(embedded?.p_query_embedding).toBe(
    `[${embeddingOf("bread rising").join(",")}]`,
  );
  expect(world.inputs("search.upsertRewriteCacheEntry")).toMatchObject([
    { rewriteResult: { embeddingQuery: "bread rising" } },
  ]);
});

test("a stored rewrite replaces the model call", async () => {
  const { world, debug } = await run({
    storage: {
      search: {
        getValidRewriteCacheEntry: async () => ({
          rewrite_result: {
            embeddingQuery: "stored text",
            detectedContentTypes: [],
          },
          expires_at: "2099-01-01T00:00:00.000Z",
        }),
      },
    },
  });

  expect(debug?.searchRewrite?.cache?.status).toBe("hit");
  expect(world.inputs("openRouter.rewriteSearchQuery")).toEqual([]);
  expect(debug?.compiledSearchPlan?.semanticQueryText).toBe("stored text");
});

test.each([
  {
    broken: "getValidRewriteCacheEntry",
    context: "search:rewrite-cache-read-fallback",
  },
  {
    broken: "upsertRewriteCacheEntry",
    context: "search:rewrite-cache-write-fallback",
  },
])("a search continues when $broken fails", async ({ broken, context }) => {
  const { world, output } = await run({
    storage: { search: { [broken]: failing("no cache") } },
  });

  expect(output.results).toHaveLength(3);
  expect(output.meta.searchRewriteStatus).toBe("llm_succeeded");
  expect(world.reported).toMatchObject([{ context }]);
});

test.each([
  {
    message: "the model is down",
    status: "llm_failed_fallback",
    warning: "search_rewrite_failed",
    reports: ["search:rewrite-deterministic-fallback"],
  },
  {
    message: "OpenRouter API key is required",
    status: "llm_unavailable_fallback",
    warning: "search_rewrite_unavailable",
    reports: [],
  },
])(
  "after '$message' the search uses the query as it is",
  async ({ message, status, warning, reports }) => {
    const { world, output } = await run({
      services: { openRouter: { rewriteSearchQuery: failing(message) } },
    });

    expect(output.meta).toMatchObject({
      searchRewriteStatus: status,
      searchRewriteWarning: warning,
    });
    expect(output.results).toHaveLength(3);
    expect(world.reported.map(({ context }) => context)).toEqual(reports);
  },
);

test("a missing provider key fails the search", async () => {
  await expect(
    run({
      services: {
        openRouter: {
          rewriteSearchQuery: failing("no key", {
            errorCode: "provider_key_missing",
          }),
        },
      },
    }),
  ).rejects.toThrow("no key");
});

test("without an embedding the search uses the keywords only", async () => {
  const { world, output, debug } = await run({
    services: { openRouter: { generateEmbedding: failing("no embedding") } },
  });

  expect(debug).toMatchObject({
    retrievalMode: "lexical",
    fallbackReason: "semantic_embedding_unavailable",
    semanticEmbedding: { requested: true, generated: false },
  });
  expect(output.results).toHaveLength(3);
  expect(world.reported.at(-1)?.context).toBe(
    "search:semantic-query-embedding-lexical-fallback",
  );
  expect(world.retrievals().at(-1)?.rpcName).toBe("lexical_search_v2");
});

test.each([
  { query: "screenshot of a bread recipe", types: ["image", "twitter"] },
  { query: "my highlight about sourdough bread", types: ["annotation"] },
  { query: "podcast episode about sourdough bread", types: ["youtube"] },
  { query: "that post about sourdough bread", types: [] },
])("'$query' searches the types $types", async ({ query, types }) => {
  const { world } = await run(
    { services: { openRouter: rewriteOf({ detectedContentTypes: ["web"] }) } },
    { query, limit: 3, rewriteQuery: true },
  );

  expect(world.retrievals().at(-1)?.payload.p_content_types ?? []).toEqual(
    types,
  );
});

test("a search for tweets with images removes the tweets without one", async () => {
  const image = { type: "image", original_url: "https://a.test/1.png" };
  const { output } = await run(
    {
      documents: [
        { id: "doc-1", type: "twitter" },
        { id: "doc-2", type: "twitter", entity: { media: [image] } },
        { id: "doc-3", type: "image" },
      ],
    },
    { query: "screenshot of a bread recipe", limit: 3 },
  );

  expect(output.results.map(({ id }) => id)).toEqual(["doc-2", "doc-3"]);
});

test("weak first results start a second retrieval with the phrases", async () => {
  const { world, debug } = await run(
    { services: { openRouter: rewriteOf(twoPhrases) } },
    { ...debugged, query: twoTopics, rewriteQuery: true },
  );

  expect(world.inputs("openRouter.generateEmbeddings")).toEqual([
    [
      ["sourdough bread", "rye flour"],
      expect.anything(),
      { signal: expect.any(AbortSignal) },
    ],
  ]);
  expect(world.retrievals()).toHaveLength(2);
  expect(debug).toMatchObject({
    semanticAnchorRetrievalConfidence: {
      outcome: "escalated",
      decisionReason: "missing_ranking_evidence",
    },
    timings: { embeddingStrategy: "retrieval_first_escalation" },
  });
});

test("strong first results need no second retrieval", async () => {
  const { world, debug } = await run(
    {
      documents: [{ id: "doc-1", ranking: { weightedAnchorEvidence: 4 } }],
      services: { openRouter: rewriteOf(twoPhrases) },
    },
    { ...debugged, query: twoTopics, rewriteQuery: true },
  );

  expect(world.retrievals()).toHaveLength(1);
  expect(debug?.semanticAnchorRetrievalConfidence?.outcome).toBe(
    "not_escalated",
  );
});

test("a failed second retrieval keeps the first results", async () => {
  const base = createSearchWorld({ documents: testDocuments(4) });
  let retrievals = 0;
  const { world, output, debug } = await run(
    {
      services: { openRouter: rewriteOf(twoPhrases) },
      workflow: {
        retrieve: async (input) => {
          retrievals += 1;
          if (retrievals === 2) throw new Error("retrieval is down");
          return base.searchWorkflow.retrieve(input);
        },
      },
    },
    { ...debugged, query: twoTopics, rewriteQuery: true },
  );

  expect(output.results.map(({ id }) => id)).toEqual([
    "doc-1",
    "doc-2",
    "doc-3",
  ]);
  expect(output.meta.searchQualityWarning).toBe("search_quality_degraded");
  expect(debug?.semanticAnchorRetrievalConfidence?.outcome).toBe(
    "anchor_retrieval_failed",
  );
  expect(world.reported).toMatchObject([
    { context: "search:semantic-anchor-retrieval-confidence-search-fallback" },
  ]);
});

test("a comparison embeds its phrases before the first retrieval", async () => {
  const { world, debug } = await run(
    { services: { openRouter: rewriteOf(twoPhrases) } },
    {
      ...debugged,
      query: "sourdough bread versus rye flour",
      rewriteQuery: true,
    },
  );

  expect(world.retrievals()).toHaveLength(1);
  expect(debug?.semanticAnchorEmbeddings).toMatchObject({
    generated: true,
    count: 2,
    texts: ["sourdough bread", "rye flour"],
  });
});

test("a named entity filter needs the feature", async () => {
  await expect(
    run({}, { query: "bread", namedEntityIds: ["entity-1"] }),
  ).rejects.toThrow("Feature flag");
});

test("a prepared search reuses its scope and its embedding", async () => {
  const world = createSearchWorld({ documents: testDocuments(3) });
  const deps = world.deps();

  const prepared = await prepareSearchRequest(
    { query: "sourdough", limit: 2 },
    deps,
  );
  const output = await executePreparedSearch(prepared, deps, {
    includeExtraEntities: false,
  });

  expect(output.results.map(({ id }) => id)).toEqual(["doc-1", "doc-2"]);
  expect(world.inputs("openRouter.generateEmbedding")).toHaveLength(1);
  const [{ preResolvedScope }] = world.inputs<SearchRetrievalInput>("retrieve");
  await expect(preResolvedScope?.resolve()).resolves.toMatchObject({
    contentIds: testDocuments(3).map(({ id }) => contentIdOf(id)),
  });
  expect(world.inputs("search.executeSearchRpc")).toHaveLength(1);
});

test("a request of another user or query has another session key", async () => {
  const hash = (userId: string, input: SearchFlowInput) =>
    buildSearchSessionRequestHash({ userId, input, searchMode: "hybrid" });

  const base = await hash("user", { query: "bread" });
  expect(await hash("user", { query: " bread " })).toBe(base);
  expect(await hash("user", { query: "bread", limit: 9, offset: 3 })).toBe(
    base,
  );
  expect(await hash("other", { query: "bread" })).not.toBe(base);
  expect(await hash("user", { query: "bread", tag: "x" })).not.toBe(base);
});

test("the search API gives its results without transcripts", async () => {
  const world = createSearchWorld({
    documents: [
      {
        id: "doc-1",
        type: "youtube",
        entity: { takes: [{ text: "take", transcript: "long" }] },
      },
      { id: "doc-2" },
    ],
  });

  const output = await searchContent(
    { query: "sourdough", limit: 2 },
    world.deps(),
  );

  expect(output.results).toMatchObject([
    { id: "doc-1", takes: [{ text: "take" }] },
    { id: "doc-2" },
  ]);
  expect(JSON.stringify(output.results)).not.toContain("transcript");
  expect(output.meta).toMatchObject({ offset: 0, limit: 2, returnedCount: 2 });
  expect(output.chunkMatches).toMatchObject([
    { resultId: "doc-1", sourceContentEntityId: `${contentIdOf("doc-1")}-0` },
    { resultId: "doc-2", sourceContentEntityId: `${contentIdOf("doc-2")}-0` },
  ]);
});

test("the search API answers with the error of a failed search", async () => {
  const world = createSearchWorld({
    workflow: { retrieve: failing("retrieval is down") },
  });

  const output = await searchContent({ query: "sourdough" }, world.deps());

  expect(output).toMatchObject({
    results: [],
    error: "retrieval is down",
    meta: { returnedCount: 0 },
  });
  expect(world.inputs("logger.error")).toHaveLength(1);
});

test("the search API needs a user", async () => {
  const world = createSearchWorld();
  await expect(
    searchContent({ query: "bread" }, world.deps({ userId: null })),
  ).rejects.toThrow("User not authenticated");
});
