// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchGridColumnDropdownLogic } from "./search-grid-column-dropdown-logic";
import { SearchGridPaginationBatchLogic } from "./search-grid-pagination-batch-logic";
import type { SearchResultsGridPaginationBatch } from "./search-result-types";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("SearchGridColumnDropdownLogic", () => {
  const mount = async (viewMode: "list" | "grid") => {
    document.body.innerHTML =
      "<button></button><div data-grid-column-dropdown><i></i></div><p></p>";
    const dropdown = { state: { isGridColumnDropdownOpen: false } };
    const viewModes: string[] = [];
    const inputs = {
      viewMode,
      isDropdownAvailable: true,
      isSurfaceActive: true,
      flushSync: (update: () => void) => update(),
    };
    const logic = new SearchGridColumnDropdownLogic({
      dropdown,
      gridColumnAnchor: { getElement: () => document.querySelector("button") },
      setIsGridColumnDropdownOpen: (isGridColumnDropdownOpen) => {
        dropdown.state = { isGridColumnDropdownOpen };
      },
      setViewMode: (mode) => viewModes.push(mode),
      initialInputs: inputs,
    });
    await logic.initialize();
    return {
      logic,
      inputs,
      viewModes,
      isOpen: () => dropdown.state.isGridColumnDropdownOpen,
      movePointerTo: (selector: string) =>
        logic.handleDocumentPointerMove(document.querySelector(selector)),
    };
  };

  it("opens on hover in the grid, and closes a second after the pointer left", async () => {
    const { logic, isOpen } = await mount("grid");
    logic.handleGridModeButtonMouseEnter();
    expect(isOpen()).toBe(true);
    logic.handleGridModeButtonMouseLeave();
    vi.advanceTimersByTime(999);
    expect(isOpen()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isOpen()).toBe(false);
  });

  it("stays open over the dropdown and closes when the pointer leaves it", async () => {
    const { logic, isOpen, movePointerTo } = await mount("grid");
    logic.handleGridModeButtonMouseEnter();
    logic.handleGridModeButtonMouseLeave();
    movePointerTo("i");
    vi.advanceTimersByTime(5_000);
    expect(isOpen()).toBe(true);
    movePointerTo("button");
    expect(isOpen()).toBe(true);
    movePointerTo("p");
    expect(isOpen()).toBe(false);
  });

  it("switches the view mode, and opens after a switch to the grid", async () => {
    const list = await mount("list");
    list.logic.handleGridModeButtonMouseEnter();
    expect(list.isOpen()).toBe(false);
    list.logic.handleGridModeButtonClick();
    expect(list.viewModes).toEqual(["grid"]);
    expect(list.isOpen()).toBe(true);

    const grid = await mount("grid");
    grid.logic.handleGridModeButtonMouseEnter();
    grid.logic.handleGridModeButtonClick();
    expect(grid.viewModes).toEqual(["list"]);
    expect(grid.isOpen()).toBe(false);
  });

  it("closes when the results leave the grid", async () => {
    const { logic, inputs, isOpen } = await mount("grid");
    logic.handleGridModeButtonMouseEnter();
    logic.receiveInputs({ ...inputs, viewMode: "list" });
    expect(isOpen()).toBe(false);
  });
});

describe("SearchGridPaginationBatchLogic", () => {
  const batch = {
    batchKey: "2:c",
    startIndex: 2,
    items: [],
    itemKeys: ["c", "d"],
  } satisfies SearchResultsGridPaginationBatch;

  const mount = async () => {
    const pane: {
      state: {
        gridPaginationPendingResultBatch: SearchResultsGridPaginationBatch | null;
      };
    } = { state: { gridPaginationPendingResultBatch: null } };
    let inputs = {
      detectedBatch: null as SearchResultsGridPaginationBatch | null,
      activeBatch: null as SearchResultsGridPaginationBatch | null,
      shouldHoldActiveBatch: true,
      resultVirtualListItemKeys: ["a", "b", "c", "d"],
      isGrid: true,
      layoutKey: "1",
      warmUpcomingGridHeights: () => {},
    };
    const logic = new SearchGridPaginationBatchLogic({
      pane,
      setPendingBatch: (gridPaginationPendingResultBatch) => {
        pane.state = { gridPaginationPendingResultBatch };
      },
      initialInputs: inputs,
    });
    await logic.initialize();
    return {
      pending: () => pane.state.gridPaginationPendingResultBatch,
      receive: (changes: Partial<typeof inputs>) => {
        inputs = { ...inputs, ...changes };
        logic.receiveInputs(inputs);
      },
    };
  };

  it("holds a new batch until its items are measured", async () => {
    const { pending, receive } = await mount();
    receive({ detectedBatch: batch });
    expect(pending()).toBe(batch);
    receive({ detectedBatch: null, activeBatch: batch });
    expect(pending()).toBe(batch);
    receive({ shouldHoldActiveBatch: false });
    expect(pending()).toBeNull();
  });

  it("forgets a batch that the results no longer hold", async () => {
    const { pending, receive } = await mount();
    receive({ detectedBatch: batch });
    expect(pending()).toBe(batch);
    receive({
      detectedBatch: null,
      resultVirtualListItemKeys: ["a", "b", "x", "d"],
    });
    expect(pending()).toBeNull();
  });
});
