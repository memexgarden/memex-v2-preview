import { resolveInitialSearchPaginationMeta } from "./search-pagination-meta";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { SearchFlowInput } from "../logic/types";
import { rankByMatchEvidence } from "./rank-by-match-evidence";
import { applyLexicalTermCoverageBoostWithDiagnostic } from "./lexical-coverage-boost";
import {
  rerankSearchResultPage,
  rerankSearchResultsWithLLM,
} from "./rerank-search-page";
import { runSearchFlow } from "./search-workflow";
import {
  contentIdOf,
  createSearchWorld,
  testDocuments,
} from "./test-search-world";

type WorldOptions = NonNullable<Parameters<typeof createSearchWorld>[0]>;

const ids = (results: Array<{ id: string }>) => results.map(({ id }) => id);
const entities = (list: Array<Record<string, unknown>>) =>
  list as unknown as ContentEntity[];
const withJev: WorldOptions["services"] = {
  typeSafe: { hasApiKey: () => true },
};
const reranked: SearchFlowInput = {
  query: "bread",
  enableRerank: true,
  limit: 2,
  rerankWindow: 4,
};
const failing = (message: string) => async () => {
  throw new Error(message);
};

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("the reranker orders its block and the pages follow that order", async () => {
  const world = createSearchWorld({
    documents: testDocuments(9),
    services: withJev,
  });

  const first = await runSearchFlow(reranked, world.deps());
  const page = (offset: number) =>
    runSearchFlow(
      { ...reranked, offset, searchSessionId: first.meta.searchSessionId },
      world.deps(),
    );
  const second = await page(2);
  const third = await page(4);

  expect(ids(first.results)).toEqual(["doc-4", "doc-3"]);
  expect(first.meta).toMatchObject({
    rerankApplied: true,
    hasMore: true,
    nextOffset: 2,
  });
  expect(ids(second.results)).toEqual(["doc-2", "doc-1"]);
  expect(second.meta).toMatchObject({ rerankApplied: true, nextOffset: 4 });
  // The next block has its own candidates.
  expect(ids(third.results)).toEqual(["doc-8", "doc-7"]);
  expect(world.inputs("rerankJev")).toHaveLength(2);
});

test("an empty reranked block is not kept", async () => {
  const world = createSearchWorld({ documents: [], services: withJev });
  const early = await runSearchFlow(reranked, world.deps());
  expect(early.results).toEqual([]);

  world.world.documents = testDocuments(1);
  const later = await runSearchFlow(reranked, world.deps());

  expect(ids(later.results)).toEqual(["doc-1"]);
});

test.each([[[4, 6]], [[6, 4]]])(
  "concurrent pages of one lost block share its ranking when %j is the order",
  async (order) => {
    const world = createSearchWorld({
      documents: testDocuments(9),
      services: withJev,
    });
    const { searchSessionStore, rerankJev } = world.searchWorkflow;
    const lookups = vi.spyOn(searchSessionStore, "get");
    const reranking = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    world.searchWorkflow.rerankJev = async (...args) => {
      reranking.resolve();
      await release.promise;
      return rerankJev(...args);
    };
    const page = (offset: number) =>
      runSearchFlow(
        { ...reranked, offset, searchSessionId: "lost" },
        world.deps(),
      );

    // The other page asks for the block while the first page builds it.
    const rebuilding = page(order[0]);
    await reranking.promise;
    const waiting = page(order[1]);
    await vi.waitFor(() =>
      expect(lookups).toHaveLastReturnedWith(
        expect.objectContaining({
          id: "lost",
          state: expect.objectContaining({ status: "building" }),
        }),
      ),
    );
    release.resolve();
    const outputs = await Promise.all([rebuilding, waiting]);

    const [third, fourth] = outputs.toSorted(
      (a, b) => a.meta.offset - b.meta.offset,
    );
    expect(ids(third.results)).toEqual(["doc-8", "doc-7"]);
    expect(ids(fourth.results)).toEqual(["doc-6", "doc-5"]);
    // Only the page that built the block reports it.
    expect(
      outputs.map(({ meta }) => [
        meta.searchSessionId,
        meta.searchSessionRebuilt,
        meta.searchSessionReused,
      ]),
    ).toEqual([
      ["lost", true, false],
      ["lost", undefined, true],
    ]);
    expect(world.inputs("rerankJev")).toHaveLength(1);
  },
);

test("the reranker reads the matched title and the first text with content", async () => {
  const world = createSearchWorld({
    documents: [
      {
        id: "doc-1",
        chunks: [
          { text: " " },
          { text: "Matched title", type: "title" },
          { text: "Matched text" },
        ],
      },
      { id: "doc-2" },
    ],
    services: withJev,
  });

  await runSearchFlow(reranked, world.deps());

  const [{ candidates }] = world.inputs<{
    candidates: Array<{ title?: string; evidence: unknown[] }>;
  }>("rerankJev");
  expect(candidates[0]).toMatchObject({
    title: "Matched title",
    evidence: [{ chunks: [{ role: "matched", text: "Matched title" }] }],
  });
  expect(candidates[1]).toMatchObject({
    evidence: [{ chunks: [{ text: "Text of doc-2" }] }],
  });
});

test("a failed Jev reranker reports the error and fails the search", async () => {
  const world = createSearchWorld({
    documents: testDocuments(3),
    services: withJev,
    workflow: { rerankJev: failing("no reranker") },
  });

  await expect(runSearchFlow(reranked, world.deps())).rejects.toThrow(
    "no reranker",
  );
  expect(world.reported).toMatchObject([
    { context: "search:rerank-jev-failed" },
  ]);
});

test.each([
  {
    name: "an invalid answer",
    rerankCandidates: async () => ({
      status: "invalid_response" as const,
      rankedIds: [],
      rerankModelSelection: { source: "openrouter" as const, model: "m" },
    }),
    context: "search:rerank-invalid-response-fallback",
  },
  {
    name: "an error",
    rerankCandidates: failing("no model"),
    context: "search:rerank-provider-fallback",
  },
])(
  "after $name the legacy reranker keeps the retrieval order",
  async ({ rerankCandidates, context }) => {
    vi.stubEnv("SEARCH_RERANK_PROVIDER", "legacy");
    const world = createSearchWorld({
      documents: testDocuments(3),
      services: withJev,
      workflow: { rerankCandidates } as WorldOptions["workflow"],
    });

    const output = await runSearchFlow(reranked, world.deps());

    expect(ids(output.results)).toEqual(["doc-1", "doc-2"]);
    expect(output.rerankQualityDegraded).toBe(true);
    expect(output.meta).toMatchObject({
      rerankApplied: false,
      searchQualityWarning: "search_quality_degraded",
    });
    expect(world.reported).toMatchObject([{ context }]);
  },
);

test("the legacy reranker gets the matched chunks of each candidate", async () => {
  vi.stubEnv("SEARCH_RERANK_PROVIDER", "legacy");
  const world = createSearchWorld({
    documents: testDocuments(3),
    services: withJev,
  });

  const output = await runSearchFlow(reranked, world.deps());

  expect(ids(output.results)).toEqual(["doc-3", "doc-2"]);
  const [{ candidates, maxRankedIds }] = world.inputs<{
    candidates: unknown[];
    maxRankedIds: number;
  }>("rerankCandidates");
  expect(maxRankedIds).toBe(3);
  const source = `${contentIdOf("doc-1")}-0`;
  expect(candidates[0]).toMatchObject({
    id: "doc-1",

    evidence: [
      {
        matchedSourceContentId: source,
        chunks: [{ role: "matched", text: `Context of ${source}` }],
      },
    ],
  });
});

test("an unknown rerank provider is an error", async () => {
  vi.stubEnv("SEARCH_RERANK_PROVIDER", "other");
  const world = createSearchWorld({
    documents: testDocuments(3),
    services: withJev,
  });

  await expect(runSearchFlow(reranked, world.deps())).rejects.toThrow(
    "SEARCH_RERANK_PROVIDER must be jev or legacy",
  );
});

test("keyword hits lead the reranked page of a one-topic query", async () => {
  const world = createSearchWorld({ services: withJev });
  const results = entities(
    testDocuments(4).map((d) => ({ ...d, type: "web" })),
  );
  const page = (strictIntentApplied: boolean) =>
    rerankSearchResultPage({
      deps: world.deps(),
      query: "bread",
      shouldRerank: true,
      shouldFindGoodMatches: true,
      rerankWindow: 3,
      results,
      chunkMatches: [],
      candidateTextByResultId: {},
      resultScores: [
        {
          resultId: "doc-1",
          contentId: "doc-1",
          ftsScore: 1,
          vectorScore: 0,
          ranking: { ftsScore: 1 },
        },
      ] as unknown as Parameters<
        typeof rerankSearchResultPage
      >[0]["resultScores"],
      retrievalQuery: {
        queryText: "bread",
        queryTextMatchMode: "OR",
        strictIntentApplied,
      },
    });

  expect(ids((await page(true)).results)).toEqual([
    "doc-1",
    "doc-3",
    "doc-2",
    "doc-4",
  ]);
  expect(ids((await page(false)).results)).toEqual([
    "doc-3",
    "doc-2",
    "doc-1",
    "doc-4",
  ]);
});

test("the model order drops unknown and repeated IDs", async () => {
  const world = createSearchWorld({
    workflow: {
      rerankCandidates: async () => ({
        status: "applied",
        rankedIds: ["b", "x", "b", "a"],
        rerankModelSelection: { source: "openrouter", model: "m" },
      }),
    } as unknown as WorldOptions["workflow"],
  });

  const results = await rerankSearchResultsWithLLM(world.deps(), {
    query: "bread",
    candidates: entities(["a", "b", "c"].map((id) => ({ id, type: "web" }))),
  });

  expect(ids(results)).toEqual(["b", "a"]);
});

const longQuery = "sourdough bread hydration kitchen temperature starter";
const allTerms = longQuery.split(" ");

test("a result with more of the query words moves up", async () => {
  const documents = testDocuments(3).map((document, index) => ({
    ...document,
    title: "",
    coveredTerms: index === 2 ? allTerms : ["bread"],
  }));
  const world = createSearchWorld({ documents });

  const output = await runSearchFlow(
    {
      query: longQuery,
      searchMode: "lexical",
      limit: 3,
      debugSearchRetrieval: true,
    },
    world.deps(),
  );

  expect(ids(output.results)).toEqual(["doc-3", "doc-1", "doc-2"]);
  const boost = output.meta.retrievalDebug?.lexicalTermCoverageBoost;
  expect(boost).toMatchObject({ applied: true, source: "post_retrieval" });
  expect(boost?.results[0]).toMatchObject({
    resultId: "doc-3",
    beforeRank: 3,
    afterRank: 1,
    coverage: 1,
  });
});

test("a result with the rarer words of the query comes first", () => {
  const ranking = rankByMatchEvidence({
    query: "sourdough bread",
    results: entities([
      { id: "a", type: "web", rankingCoveredTerms: ["bread"] },
      { id: "b", type: "web", rankingCoveredTerms: ["bread"] },
      { id: "c", type: "web", rankingCoveredTerms: ["bread"] },
      { id: "d", type: "web", rankingCoveredTerms: ["sourdough"] },
    ]),
    isOrderedByEvidence: false,
  });

  expect(ids(ranking?.results ?? [])[0]).toBe("d");
  expect(ranking?.goodMatchResultIds?.size).toBe(0);
});

test("an exact phrase match in both channels keeps the first place", async () => {
  const results = entities([
    { id: "a", type: "web", title: "" },
    { id: "b", type: "web", title: longQuery },
  ]);
  const boosted = async (searchableUnitCount: number) => {
    const boost = await runBoundaryEffect(
      applyLexicalTermCoverageBoostWithDiagnostic({
        query: longQuery,
        results,
        resultScores: [
          {
            resultId: "a",
            contentId: "a",
            ftsScore: 1,
            vectorScore: 1,
            ranking: { exactPhraseWeight: 1, searchableUnitCount },
          },
        ] as unknown as Parameters<
          typeof applyLexicalTermCoverageBoostWithDiagnostic
        >[0]["resultScores"],
      }),
    );
    return boost.results;
  };

  expect(ids(await boosted(32))).toEqual(["a", "b"]);
  expect(ids(await boosted(33))).toEqual(["b", "a"]);
});

test("a page without a stored session says that paging is unavailable", () => {
  const meta = (sessionPersistenceFailed: boolean) =>
    resolveInitialSearchPaginationMeta({
      shouldPageRankedResults: true,
      shouldCreateSearchSession: true,
      sessionPersistenceFailed,
      searchSessionId: "session",
      requestedOffset: 0,
      requestedLimit: 2,
      visibleBaseResultCount: 2,
      totalBaseResultCount: 5,
    });

  expect(meta(false)).toMatchObject({
    hasMore: true,
    nextOffset: 2,
    searchSessionId: "session",
  });
  expect(meta(true)).toEqual({
    hasMore: false,
    searchPaginationWarning: "search_pagination_unavailable",
  });
});
