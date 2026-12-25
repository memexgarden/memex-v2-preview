import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SearchFlowInput } from "../logic/types";
import { runSearchFlow } from "./search-workflow";
import { createSearchWorld, testDocuments } from "./test-search-world";

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const deep = { query: "bread", enableRerank: true, limit: 8, rerankWindow: 16 };

/** Follows the pages of an AI search until it says that no more follow. */
async function readList({
  goodIds,
  input = {},
  limitLooseResults = true,
}: {
  goodIds: string[];
  input?: Partial<SearchFlowInput>;
  limitLooseResults?: boolean;
}) {
  const world = createSearchWorld({
    documents: testDocuments(40),
    services: { typeSafe: { hasApiKey: () => true } },
    workflow: {
      findGoodMatchesJev: async ({ candidates }) =>
        candidates.map(({ id }) => id).filter((id) => goodIds.includes(id)),
    },
  });
  const ids: string[] = [];
  let next: Partial<SearchFlowInput> | undefined = {};
  while (next) {
    const { results, meta } = await runSearchFlow(
      { ...deep, ...input, ...next },
      world.deps(),
      { limitLooseResults },
    );
    ids.push(...results.map(({ id }) => id));
    next = meta.hasMore
      ? { offset: meta.nextOffset, searchSessionId: meta.searchSessionId }
      : undefined;
  }
  return {
    ids,
    good: ids.filter((id) => goodIds.includes(id)),
    loose: ids.filter((id) => !goodIds.includes(id)),
  };
}

test.each([
  { name: "over several pages", input: {} },
  { name: "on one page", input: { limit: 30, rerankWindow: 30 } },
])(
  "ten loosely related results follow the good matches $name",
  async ({ input }) => {
    const { ids, good, loose } = await readList({
      goodIds: ["doc-1", "doc-2"],
      input,
    });

    expect(good).toHaveLength(2);
    expect(loose).toHaveLength(10);
    expect(ids).toEqual([...good, ...loose]);
  },
);

test("good matches that fill a block continue in the next one", async () => {
  const goodIds = testDocuments(18).map(({ id }) => id);

  const { ids, good, loose } = await readList({ goodIds });

  expect(good).toHaveLength(18);
  expect(loose).toHaveLength(10);
  expect(ids).toEqual([...good, ...loose]);
});

test("the limit holds when only the earlier block has good matches", async () => {
  const goodIds = testDocuments(16).map(({ id }) => id);

  const { good, loose } = await readList({ goodIds });

  expect(good).toHaveLength(16);
  expect(loose).toHaveLength(10);
});

test("a search without good matches keeps all its results", async () => {
  const { ids } = await readList({ goodIds: [] });

  expect(new Set(ids).size).toBe(40);
});

test("a caller that does not ask for the limit gets all results", async () => {
  const { ids } = await readList({
    goodIds: ["doc-1", "doc-2"],
    limitLooseResults: false,
  });

  expect(new Set(ids).size).toBe(40);
});
