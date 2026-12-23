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

it("finishes card details after a content set update replaces a pending read", async () => {
  const oldDetails = deferred();
  const emptyDetails = {
    extraEntities: [],
    referencesByContentEntityId: {},
    annotationEntities: [],
    referencedEntities: [],
    referencedTags: [],
    noteEntitiesByResultId: {},
    namedEntitiesByResultId: {},
  };
  let detailReads = 0;
  const { logic, inputs, globalLogic, callsTo, settle } = await startDashboard({
    answers: {
      "search.enrichSearchResultsRelatedContent": async () => {
        detailReads += 1;
        if (detailReads === 1) await oldDetails.promise;
        return emptyDetails;
      },
    },
    pages: [{ results: fixtureResults }],
  });
  expect(logic.state.annotationHydrationState).toBe("running");
  globalLogic.addContentEntitiesToCache(fixtureResults);
  logic.receiveInputs({
    ...inputs,
    contentEntitySet: {
      key: "videos",
      ids: [fixtureResults[1].id],
      updateMode: "patch",
    },
    contentEntitySetLoadState: "success",
  });
  await settle();
  expect(callsTo("search", "enrichSearchResultsRelatedContent")).toHaveLength(
    2,
  );
  expect(logic.state.filteredResults.map((result) => result.id)).toEqual([
    fixtureResults[1].id,
  ]);
  expect(logic.state.annotationHydrationState).toBe("success");
  oldDetails.resolve();
  await settle();
  expect(logic.state.annotationHydrationState).toBe("success");
});
