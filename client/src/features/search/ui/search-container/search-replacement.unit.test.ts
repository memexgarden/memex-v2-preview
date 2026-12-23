// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { deferred, fixtureResults, startDashboard } from "./test-search-logic";

it("shows a text search while the previous stream is still closing", async () => {
  const closing = deferred();
  const { logic, searchCalls, closedStreams, settle } = await startDashboard({
    pages: [
      { results: fixtureResults, hold: true },
      { results: fixtureResults.slice(1) },
    ],
    streamReturn: closing.promise,
  });
  try {
    logic.setSearchMode("lexical");
    logic.setQuery("zettelkasten");
    const submitted = logic.submitQuery();
    await settle();
    expect(closedStreams()).toBe(1);
    expect(searchCalls.at(-1)).toMatchObject({ query: "zettelkasten" });
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual(
      fixtureResults.slice(1).map((result) => result.id),
    );
    expect(logic.state.loadState).toBe("success");
    await submitted;
  } finally {
    closing.resolve();
  }
});

it("releases a pending page and ignores its late results after a new query", async () => {
  const oldPage = deferred();
  const { logic, closedStreams, settle } = await startDashboard({
    pages: [
      { results: fixtureResults.slice(0, 1), hasMore: true, nextOffset: 1 },
      {
        results: fixtureResults.slice(1),
        hold: true,
        firstRead: oldPage.promise,
      },
      { results: fixtureResults.slice(2), hasMore: true, nextOffset: 1 },
    ],
  });
  const page = logic.loadMore();
  expect(logic.state.loadMoreState).toBe("running");
  logic.setQuery("why we forget what we read");
  await logic.submitQuery();
  await page;
  expect(closedStreams()).toBe(1);
  expect(logic.state.loadMoreState).toBe("pristine");
  oldPage.resolve();
  await settle();
  expect(logic.state.filteredResults.map((result) => result.id)).toEqual([
    fixtureResults[2].id,
  ]);
  expect(logic.state.activeSearchNextOffset).toBe(1);
  expect(logic.state.loadState).toBe("success");
});
