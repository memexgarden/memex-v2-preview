// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES } from "./filter-scope-expression";
import type { SearchLogicProps } from "./search-logic-types";
import {
  createSearchLogicHarness,
  fixtureResults,
  fixtureTitles,
} from "./test-fixtures/search-logic-harness";

const query = fixtureTitles[0];

async function start(inputs?: Partial<SearchLogicProps>) {
  const harness = await createSearchLogicHarness({
    inputs,
    pages: [{ results: fixtureResults }],
  });
  onTestFinished(harness.dispose);
  await harness.logic.initialize();
  await harness.settle();
  return harness;
}

describe("SearchLogic initial state", () => {
  it("starts the dashboard with its default exclusions and the initial query", async () => {
    const { logic, searchCalls } = await start({ initialQuery: query });

    expect(logic.state.query).toBe(query);
    expect(logic.state.excludedContentTypes).toEqual([
      ...DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES,
    ]);
    expect(searchCalls[0]).toMatchObject({ query });
  });

  it("starts other surfaces without exclusions", async () => {
    const harness = await createSearchLogicHarness({
      inputs: { displayContext: "overlay-select" },
    });
    onTestFinished(harness.dispose);

    expect(harness.logic.state.excludedContentTypes).toEqual([]);
  });

  it("locks the filters that a shared search defines", async () => {
    const harness = await createSearchLogicHarness({
      inputs: {
        sharedSearchScope: {
          resourceType: "search_scope",
          sharedResourceId: fixtureResults[0].id,
          ownerUserId: fixtureResults[1].id,
          accessMode: "public",
          definition: { query, contentTypes: ["youtube"], sortBy: "date-asc" },
          tagEntities: [],
        },
      },
    });
    onTestFinished(harness.dispose);

    expect(harness.logic.state.query).toBe(query);
    expect(harness.logic.state.isSharedQueryLocked).toBe(true);
    expect(harness.logic.state.isSharedSortLocked).toBe(true);
    expect(harness.logic.state.isSharedTagsLocked).toBe(false);
    expect(harness.logic.state.contentTypes).toEqual(["youtube"]);
  });
});

describe("SearchLogic filters", () => {
  it("runs a new search when a content type filter changes", async () => {
    const { logic, searchCalls, settle } = await start();

    await logic.toggleContentType("youtube");
    await settle();

    expect(logic.state.contentTypes).toEqual(["youtube"]);
    expect(searchCalls.length).toBeGreaterThan(1);
    logic.toggleContentType("youtube");
    await settle();
    expect(logic.state.contentTypes).toEqual([]);
    expect(logic.state.excludedContentTypes).toContain("youtube");
  });

  it("sorts by date and resets the filters", async () => {
    const { logic, searchCalls, settle } = await start();

    await logic.setSortBy("date-asc");
    await settle();
    expect(logic.state.sortBy).toBe("date-asc");
    expect(searchCalls.at(-1)).toMatchObject({ sortBy: "date-asc" });

    await logic.resetSearchFilters();
    await settle();
    expect(logic.state.sortBy).toBeUndefined();
  });

  it("rejects a start date after the end date", async () => {
    const { logic, settle } = await start();
    const end = fixtureResults[0].created_at + 1_000;

    await logic.setEndDate(end);
    await settle(1_100);
    await logic.setStartDate(end + 1);

    expect(logic.state.startDate).toBe(end + 1);
    expect(logic.state.viewTimeRangeErrorMessage).toBe(
      "From must be before Until.",
    );
  });

  it("opens and closes the filter sidebar and reports it", async () => {
    const onFiltersToggle = vi.fn();
    const { logic } = await start({ onFiltersToggle });
    const wasOpen = logic.state.isFiltersOpen;

    logic.toggleFilters();

    expect(logic.state.isFiltersOpen).toBe(!wasOpen);
    expect(onFiltersToggle).toHaveBeenCalledWith(!wasOpen);
  });
});

describe("SearchLogic surface state", () => {
  it("opens the share modal and loads the shared links", async () => {
    const { logic, settle, callsTo } = await start();

    logic.openShareModal();
    await settle();
    expect(logic.state.isShareModalOpen).toBe(true);
    expect(callsTo("search", "listSharedSearchLinks")).toHaveLength(1);
    expect(logic.state.sharedLinksLoadState).toBe("success");

    logic.setShareTitle(query);
    expect(logic.state.shareTitle).toBe(query);
    logic.closeShareModal();
    expect(logic.state.isShareModalOpen).toBe(false);
  });

  it("switches the result view and stores the grid column limit", async () => {
    const onViewModeChange = vi.fn();
    const { logic, settle, callsTo } = await start({ onViewModeChange });

    logic.setViewMode("list");
    logic.setGridMaxColumnCount(3);
    await settle();

    expect(logic.state.viewMode).toBe("grid");
    expect(logic.state.gridMaxColumnCount).toBe(3);
    expect(callsTo("searchPersistence", "setGridMaxColumnCount")).toEqual([
      {
        module: "searchPersistence",
        method: "setGridMaxColumnCount",
        args: [3],
      },
    ]);
    expect(onViewModeChange).toHaveBeenLastCalledWith("grid");
  });

  it("expands and collapses the mobile search", async () => {
    const { logic } = await start();

    logic.openDashboardMobileSearch();
    expect(logic.state.dashboardMobileSearchState).toBe("expanded");
    logic.collapseDashboardMobileSearch();
    expect(logic.state.dashboardMobileSearchState).toBe("collapsed");
  });

  it("shows and hides the notes of a result and reports the notes view", async () => {
    const onNotesViewStateChange = vi.fn();
    const { logic } = await start({ onNotesViewStateChange });
    const id = fixtureResults[1].id;

    logic.showNotes(id);
    expect(logic.state.notesContentViewId).toBe(id);
    expect(onNotesViewStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ contentEntityId: id }),
    );

    logic.hideNotes();
    expect(logic.state.notesContentViewId).toBeUndefined();
    expect(onNotesViewStateChange).toHaveBeenLastCalledWith(null);
  });
});
