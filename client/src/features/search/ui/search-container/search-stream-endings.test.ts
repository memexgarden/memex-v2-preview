import { expect, it } from "vitest";
import { setupSearchApp } from "./test-search-app";
import { fixtureResults } from "./test-search-logic";

const firstPage = [
  {
    type: "results",
    results: fixtureResults.slice(0, 1),
    meta: { returnedCount: 1, hasMore: true, nextOffset: 1 },
  },
  {
    type: "complete",
    meta: { returnedCount: 1, hasMore: true, nextOffset: 1 },
  },
];

/** Answers each text search with the next list of stream events. */
async function startTextSearch(streams: object[][]) {
  const app = await setupSearchApp();
  const inputs: unknown[] = [];
  await app.logic.initialize();
  app.cloud.setMockResponse("stream-search", async (input: unknown) => {
    inputs.push(input);
    return streams[inputs.length - 1] ?? [];
  });
  app.logic.setSearchMode("hybrid");
  app.logic.setQuery("why we forget what we read");
  return { ...app, inputs };
}

it("fails a next page whose stream ends early and keeps the shown results", async () => {
  const { logic, inputs } = await startTextSearch([firstPage, []]);
  await logic.submitQuery();
  await expect.poll(() => logic.state.loadState).toBe("success");
  expect(logic.state.canLoadMore).toBe(true);

  await Promise.allSettled([logic.loadMore()]);

  expect(inputs).toHaveLength(2);
  expect(logic.state.loadMoreState).toBe("error");
  expect(logic.state.filteredResults.map(({ id }) => id)).toEqual([
    fixtureResults[0].id,
  ]);
}, 30_000);

it("shows an error, not an empty result, when a search stream ends early", async () => {
  const { logic, inputs } = await startTextSearch([[]]);

  await Promise.allSettled([logic.submitQuery()]);

  expect(inputs).toHaveLength(1);
  expect(logic.state.loadState).toBe("error");
}, 30_000);
