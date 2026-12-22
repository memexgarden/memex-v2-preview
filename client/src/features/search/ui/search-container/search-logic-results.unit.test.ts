// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import {
  createSearchLogicHarness,
  fixtureResults,
  fixtureTitles,
  type SearchPage,
} from "./test-fixtures/search-logic-harness";

const ids = fixtureResults.map((result) => result.id);

async function startDashboard(pages: SearchPage[]) {
  const harness = await createSearchLogicHarness({ pages });
  onTestFinished(harness.dispose);
  await harness.logic.initialize();
  await harness.settle();
  return harness;
}

describe("SearchLogic results", () => {
  it("runs the first dashboard search and shows its results", async () => {
    const { logic, searchCalls, errors, callsTo } = await startDashboard([
      { results: fixtureResults, hasMore: true, nextOffset: 3 },
    ]);

    expect(searchCalls).toHaveLength(1);
    expect(searchCalls[0]).toMatchObject({ offset: 0, searchMode: "lexical" });
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual(ids);
    expect(logic.state.canLoadMore).toBe(true);
    expect(logic.getAllResults().map((result) => result.id)).toEqual(ids);
    expect(
      callsTo("pageInteractions", "listFailedUrlInboxEntries"),
    ).toHaveLength(1);
    expect(callsTo("search", "loadSearchResultNotePresence")).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it("loads the next page from the next offset and appends it", async () => {
    const { logic, searchCalls, errors } = await startDashboard([
      { results: fixtureResults.slice(0, 2), hasMore: true, nextOffset: 2 },
      { results: fixtureResults.slice(2) },
    ]);

    await logic.loadMore();

    expect(searchCalls).toHaveLength(2);
    expect(searchCalls[1]).toMatchObject({ offset: 2 });
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual(ids);
    expect(logic.state.loadMoreState).toBe("success");
    expect(logic.state.canLoadMore).toBe(false);
    expect(errors).toEqual([]);
  });

  it("runs a new search for a submitted query and replaces the results", async () => {
    const { logic, searchCalls } = await startDashboard([
      { results: fixtureResults },
      { results: fixtureResults.slice(1, 2) },
    ]);
    const query = fixtureTitles[1];

    logic.setQuery(query);
    await expect(logic.submitQuery()).resolves.toBe("submitted");

    expect(searchCalls).toHaveLength(2);
    expect(searchCalls[1]).toMatchObject({ query, offset: 0 });
    expect(logic.state.query).toBe(query);
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual([
      ids[1],
    ]);
  });

  it("submits the draft query of the composer", async () => {
    const { logic, searchCalls, settle } = await startDashboard([
      { results: fixtureResults },
      { results: fixtureResults.slice(0, 1) },
    ]);
    const query = fixtureTitles[0];

    logic.setDraftQuery(query);
    expect(logic.state.draftQuery).toBe(query);
    await logic.submitDraftQuery();
    await settle();

    expect(logic.state.query).toBe(query);
    expect(searchCalls.at(-1)).toMatchObject({ query });
  });

  it("toggles and clears the selection of results", async () => {
    const { logic, settle, callsTo } = await startDashboard([
      { results: fixtureResults },
    ]);

    logic.toggleSelection(ids[0]);
    logic.toggleSelection(ids[1]);
    expect(logic.state.selectedContentIds).toEqual([ids[0], ids[1]]);
    logic.toggleSelection(ids[0]);
    expect(logic.state.selectedContentIds).toEqual([ids[1]]);
    logic.clearSelection();
    expect(logic.state.selectedContentIds).toEqual([]);
    await settle();
    expect(
      callsTo("searchPersistence", "setSelectedContentIds").length,
    ).toBeGreaterThan(0);
  });

  it("selects the range between the last selected result and an index", async () => {
    const { logic } = await startDashboard([{ results: fixtureResults }]);

    logic.toggleSelection(ids[0], { index: 0 });
    logic.selectRange(2);

    expect([...logic.state.selectedContentIds].sort()).toEqual([...ids].sort());
  });

  it("moves the keyboard focus through the results", async () => {
    const { logic } = await startDashboard([{ results: fixtureResults }]);
    logic.setViewMode("list");

    logic.navigateDown();
    expect(logic.state.selectedIndex).toBe(0);
    logic.navigateDown();
    expect(logic.state.selectedIndex).toBe(1);
    logic.navigateUp();
    expect(logic.state.selectedIndex).toBe(0);
    logic.focusResultIndex(2);
    expect(logic.getSelectedNavigableResultId()).toBe(ids[2]);
    logic.clearFocusedResultSelection();
    expect(logic.state.selectedIndex).toBeUndefined();
  });

  it("moves the keyboard focus between grid lanes", async () => {
    const { logic } = await startDashboard([{ results: fixtureResults }]);
    logic.setViewMode("grid");
    const item = (index: number, lane: number, start: number) => ({
      resultId: ids[index],
      navigationIndex: index,
      virtualIndex: index,
      lane,
      start,
      end: start + 100,
      center: start + 50,
    });
    logic.setGridNavigationItems([
      item(0, 0, 0),
      item(1, 1, 0),
      item(2, 0, 110),
    ]);

    logic.focusResultIndex(0);
    logic.navigateRight();
    expect(logic.state.selectedIndex).toBe(1);
    logic.navigateLeft();
    expect(logic.state.selectedIndex).toBe(0);
    logic.navigateDown();
    expect(logic.state.selectedIndex).toBe(2);
    logic.navigateUp({ select: true });
    expect(logic.state.selectedIndex).toBe(0);
    expect([...logic.state.selectedContentIds].sort()).toEqual(
      [ids[0], ids[1], ids[2]].sort(),
    );
  });

  it("starts no search after cleanup", async () => {
    const { logic, searchCalls } = await startDashboard([
      { results: fixtureResults, hasMore: true, nextOffset: 3 },
    ]);

    await logic.cleanup();
    await logic.loadMore();

    expect(searchCalls).toHaveLength(1);
  });
});
