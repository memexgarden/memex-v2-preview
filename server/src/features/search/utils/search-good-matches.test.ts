import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SearchFlowInput } from "../logic/types";
import { nameKey, SAME_PASSAGE_KEY } from "./search-match-plan";
import { runSearchFlow } from "./search-workflow";
import { createSearchWorld } from "./test-search-world";

type WorldOptions = NonNullable<Parameters<typeof createSearchWorld>[0]>;

const ids = (results: Array<{ id: string }>) => results.map(({ id }) => id);
const topicOnly = [nameKey("gta")];
const exact = ["gta 6", SAME_PASSAGE_KEY];
const documents: WorldOptions["documents"] = [
  { id: "doc-1", coveredTerms: topicOnly },
  { id: "doc-2", coveredTerms: [] },
  { id: "doc-3", coveredTerms: exact },
  { id: "doc-4", coveredTerms: topicOnly },
];
const text: SearchFlowInput = {
  query: "gta 6",
  searchMode: "lexical",
  limit: 10,
};
const deep: SearchFlowInput = {
  query: "gta 6",
  enableRerank: true,
  limit: 2,
  rerankWindow: 4,
};
const withJev = { typeSafe: { hasApiKey: () => true } };
const inOrder = async ({
  candidates,
}: {
  candidates: Array<{ id: string }>;
}) => ({
  rankedIds: ids(candidates),
  confidentIds: [] as string[],
  rerankModelSelection: { source: "typesafe" as const, model: "test-model" },
});

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("text search puts the results that match the query first", async () => {
  const world = createSearchWorld({ documents });

  const { results, meta } = await runSearchFlow(text, world.deps());

  expect(results[0].id).toBe("doc-3");
  expect(meta.goodMatchResultIds).toEqual(["doc-3"]);
});

test("a result with the rarer words of the query comes first", async () => {
  const world = createSearchWorld({
    documents: [
      { id: "doc-1", coveredTerms: ["mission"] },
      { id: "doc-2", coveredTerms: ["mission"] },
      { id: "doc-3", coveredTerms: ["mission"] },
      { id: "doc-4", coveredTerms: ["gta 6"] },
    ],
  });

  const { results, meta } = await runSearchFlow(
    { ...text, query: "gta 6 missions" },
    world.deps(),
  );

  expect(results[0].id).toBe("doc-4");
  expect(meta.goodMatchResultIds).toEqual([]);
});

test("a search by date names no good matches", async () => {
  const world = createSearchWorld({ documents });

  const { meta } = await runSearchFlow(
    { ...text, sortBy: "date-desc" },
    world.deps(),
  );

  expect(meta.goodMatchResultIds).toBeUndefined();
});

test("in AI search the judge decides, also on the next page", async () => {
  const world = createSearchWorld({
    documents,
    services: withJev,
    workflow: {
      rerankJev: inOrder,
      findGoodMatchesJev: async () => ["doc-2", "doc-4"],
    },
  });

  const first = await runSearchFlow(deep, world.deps());
  const second = await runSearchFlow(
    { ...deep, offset: 2, searchSessionId: first.meta.searchSessionId },
    world.deps(),
  );

  expect(new Set(ids(first.results))).toEqual(new Set(["doc-2", "doc-4"]));
  expect(new Set(first.meta.goodMatchResultIds)).toEqual(
    new Set(["doc-2", "doc-4"]),
  );
  expect(new Set(ids(second.results))).toEqual(new Set(["doc-1", "doc-3"]));
  expect(second.meta.goodMatchResultIds).toEqual([]);
});

test("a result that the reranker is confident about is a good match", async () => {
  const world = createSearchWorld({
    documents,
    services: withJev,
    workflow: {
      rerankJev: async (input) => ({
        ...(await inOrder(input)),
        confidentIds: ["doc-1"],
      }),
      findGoodMatchesJev: async () => ["doc-4"],
    },
  });

  const { results } = await runSearchFlow(deep, world.deps());

  expect(new Set(ids(results))).toEqual(new Set(["doc-1", "doc-4"]));
});

test.each([
  { name: "finds nothing", findGoodMatchesJev: async () => [], reported: [] },
  {
    name: "fails",
    findGoodMatchesJev: async () => {
      throw new Error("no judge");
    },
    reported: [{ context: "search:judge-matches-failed" }],
  },
])(
  "when the judge $name, the words of the query decide",
  async ({ findGoodMatchesJev, reported }) => {
    const world = createSearchWorld({
      documents,
      services: withJev,
      workflow: { rerankJev: inOrder, findGoodMatchesJev },
    });

    const { results, meta } = await runSearchFlow(deep, world.deps());

    expect(results[0].id).toBe("doc-3");
    expect(meta.goodMatchResultIds).toEqual(["doc-3"]);
    expect(world.reported).toMatchObject(reported);
  },
);

test("a later block has no good matches once a loose result was shown", async () => {
  const findGoodMatchesJev = vi.fn(
    async ({ candidates }: { candidates: Array<{ id: string }> }) =>
      ids(candidates).filter((id) => id === "doc-1"),
  );
  const world = createSearchWorld({
    documents,
    services: withJev,
    workflow: { rerankJev: inOrder, findGoodMatchesJev },
  });
  const blocksOfTwo = { ...deep, limit: 1, rerankWindow: 2 };

  const first = await runSearchFlow(blocksOfTwo, world.deps());
  const third = await runSearchFlow(
    { ...blocksOfTwo, offset: 2, searchSessionId: first.meta.searchSessionId },
    world.deps(),
  );

  expect(first.meta.goodMatchResultIds).toEqual(["doc-1"]);
  expect(third.results).toHaveLength(1);
  expect(third.meta.goodMatchResultIds).toEqual([]);
  expect(findGoodMatchesJev).toHaveBeenCalledTimes(1);
});

test("a later block is judged while every result was a good match", async () => {
  const findGoodMatchesJev = vi.fn(
    async ({ candidates }: { candidates: Array<{ id: string }> }) =>
      ids(candidates),
  );
  const world = createSearchWorld({
    documents,
    services: withJev,
    workflow: { rerankJev: inOrder, findGoodMatchesJev },
  });
  const blocksOfTwo = { ...deep, limit: 1, rerankWindow: 2 };

  const first = await runSearchFlow(blocksOfTwo, world.deps());
  const third = await runSearchFlow(
    { ...blocksOfTwo, offset: 2, searchSessionId: first.meta.searchSessionId },
    world.deps(),
  );

  expect(third.meta.goodMatchResultIds).toEqual(ids(third.results));
});
