import { Virtualizer } from "@tanstack/react-virtual";
import { describe, expect, it } from "vitest";
import type { SearchResultsListItem } from "./search-result-types";
import {
  SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX,
  firstMovedItem,
  getSectionKeys,
  getSectionTitleResizes,
  insertSearchResultsSectionTitles,
  isSearchResultsSectionTitle,
  placeSectionTitles,
  spreadSectionTitle,
} from "./search-results-sections";

const GAP_PX = 10;

const results = (...ids: string[]) =>
  ids.map((id) => ({ id, type: "web" }) as SearchResultsListItem);

const names = (items: SearchResultsListItem[]) =>
  items.map((item) =>
    isSearchResultsSectionTitle(item)
      ? `[${item.section}]`
      : "id" in item
        ? item.id
        : item.listItemType,
  );

const inLanes = (items: SearchResultsListItem[], laneCount: number) =>
  items.flatMap((item) => spreadSectionTitle(item, laneCount));

/** A list as the app lays it out, which can show other items later. */
function createGrid(laneCount: number, heights: Record<string, number>) {
  let items: SearchResultsListItem[] = [];
  let placedKeys: string[] = [];
  const keyOf = (item: SearchResultsListItem) =>
    "id" in item ? item.id : item.renderKey;
  const optionsFor = (shown: SearchResultsListItem[]) => ({
    count: shown.length,
    lanes: laneCount,
    gap: GAP_PX,
    laneAssignmentMode: "estimate" as const,
    initialRect: { width: 800, height: 10_000 },
    getScrollElement: () => null,
    scrollToFn: () => undefined,
    observeElementRect: () => undefined,
    observeElementOffset: () => undefined,
    getItemKey: (index: number) => keyOf(shown[index]),
    estimateSize: (index: number) => {
      const item = shown[index];
      return isSearchResultsSectionTitle(item)
        ? SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX[item.section]
        : heights[keyOf(item)];
    },
  });
  const virtualizer = new Virtualizer<HTMLDivElement, HTMLDivElement>(
    optionsFor([]),
  );
  return {
    virtualizer,
    show(results: SearchResultsListItem[]) {
      items = inLanes(results, laneCount);
      virtualizer.setOptions(optionsFor(items));
      virtualizer.getTotalSize();
      const keys = getSectionKeys(items, keyOf);
      const from = firstMovedItem(placedKeys, keys);
      placedKeys = keys;
      if (from != null) placeSectionTitles({ virtualizer, items, from });
    },
    resize(id: string, height: number) {
      virtualizer.resizeItem(items.map(keyOf).indexOf(id), height);
      virtualizer.getTotalSize();
    },
    titleResizes: () =>
      getSectionTitleResizes({
        items,
        measurements: virtualizer.measurementsCache,
        gapPx: GAP_PX,
      }),
    place: () =>
      items.map((item, index) => {
        const { lane, start, end } = virtualizer.measurementsCache[index];
        return { name: names([item])[0], lane, start, end };
      }),
  };
}

describe("insertSearchResultsSectionTitles", () => {
  it("puts a title before each group", () => {
    expect(
      names(
        insertSearchResultsSectionTitles(results("a", "b", "c", "d"), [
          "a",
          "b",
        ]),
      ),
    ).toEqual(["[good]", "a", "b", "[related]", "c", "d"]);
  });

  it("keeps a good match of a later page below the related results", () => {
    expect(
      names(
        insertSearchResultsSectionTitles(results("a", "b", "c"), ["a", "c"]),
      ),
    ).toEqual(["[good]", "a", "[related]", "b", "c"]);
  });

  it("shows one title while every result is a good match", () => {
    expect(
      names(insertSearchResultsSectionTitles(results("a", "b"), ["a", "b"])),
    ).toEqual(["[good]", "a", "b"]);
  });

  it("shows no title without a good match", () => {
    const items = results("a", "b");
    expect(insertSearchResultsSectionTitles(items, [])).toBe(items);
    expect(insertSearchResultsSectionTitles(items, undefined)).toBe(items);
    expect(insertSearchResultsSectionTitles(items, ["gone"])).toBe(items);
  });

  it("gives no title to a group whose results the list hides", () => {
    const items = results("note", "a", "b");
    const isNote = (item: SearchResultsListItem) =>
      "id" in item && item.id === "note";
    expect(insertSearchResultsSectionTitles(items, ["note"], isNote)).toBe(
      items,
    );
    expect(
      names(
        insertSearchResultsSectionTitles(
          results("a", "note", "b"),
          ["a", "b"],
          isNote,
        ),
      ),
    ).toEqual(["[good]", "a", "note", "b"]);
  });

  it("leaves items that are not results where they are", () => {
    const promo: SearchResultsListItem = {
      listItemType: "twitter-install-promo",
      renderKey: "twitter-install-promo",
    };
    const [first, second] = results("a", "b");
    expect(
      names(insertSearchResultsSectionTitles([first, promo, second], ["a"])),
    ).toEqual(["[good]", "a", "twitter-install-promo", "[related]", "b"]);
  });
});

describe("firstMovedItem", () => {
  it("is the first position with another result", () => {
    expect(firstMovedItem(["a", "b"], ["a", "b"])).toBeUndefined();
    expect(firstMovedItem(["a", "b"], ["a", "x", "b"])).toBe(1);
    expect(firstMovedItem(["a"], ["a", "b"])).toBe(1);
    expect(firstMovedItem(["a", "b"], [])).toBe(0);
  });
});

describe("section titles in the grid", () => {
  const heights = { a: 300, b: 120, c: 210, d: 80, e: 90, f: 70, g: 60, h: 50 };
  const all = results("a", "b", "c", "d", "e", "f", "g", "h");
  const sections = insertSearchResultsSectionTitles(all, ["a", "b", "c", "d"]);
  type Grid = ReturnType<typeof createGrid>;
  const cardsOf = (grid: Grid, ...ids: string[]) =>
    ids.map((id) => grid.place().find(({ name }) => name === id)!);
  const expectOneLineFromTheLeft = (
    grid: Grid,
    line: number,
    ...ids: string[]
  ) => {
    const cards = cardsOf(grid, ...ids);
    expect(cards.map(({ lane }) => lane)).toEqual(ids.map((_, lane) => lane));
    for (const { start } of cards) expect(start).toBeCloseTo(line, 1);
  };
  const lineBelow = (section: "good" | "related", above: number) =>
    above + SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX[section] + GAP_PX;
  const lowestEnd = (grid: Grid, ...ids: string[]) =>
    Math.max(...cardsOf(grid, ...ids).map(({ end }) => end)) + GAP_PX;

  it("starts the cards below each title on one line, from the left", () => {
    const grid = createGrid(3, heights);
    grid.show(sections);
    expectOneLineFromTheLeft(grid, lineBelow("good", 0), "a", "b", "c");
    expectOneLineFromTheLeft(
      grid,
      lineBelow("related", lowestEnd(grid, "a", "b", "c", "d")),
      "e",
      "f",
      "g",
    );
  });

  it("aligns the lanes when there are fewer good matches than lanes", () => {
    const grid = createGrid(3, heights);
    grid.show(
      insertSearchResultsSectionTitles(results("a", "e", "f", "g"), ["a"]),
    );
    expectOneLineFromTheLeft(
      grid,
      lineBelow("related", lowestEnd(grid, "a")),
      "e",
      "f",
      "g",
    );
  });

  it("does not keep the lanes of the results that the list showed before", () => {
    const grid = createGrid(3, heights);
    grid.show(all);
    grid.show(
      insertSearchResultsSectionTitles(results("h", "g", "f", "e"), ["h"]),
    );
    expectOneLineFromTheLeft(
      grid,
      lineBelow("related", lowestEnd(grid, "h")),
      "g",
      "f",
      "e",
    );
    grid.show(sections);
    expectOneLineFromTheLeft(grid, lineBelow("good", 0), "a", "b", "c");
  });

  it("leaves the cards in place when a later page brings the second title", () => {
    const grid = createGrid(3, heights);
    const good = ["a", "b", "c", "d"];
    grid.show(insertSearchResultsSectionTitles(all.slice(0, 4), good));
    grid.resize("a", 420);
    const before = cardsOf(grid, ...good);
    grid.show(sections);
    expect(cardsOf(grid, ...good)).toEqual(before);
    expectOneLineFromTheLeft(
      grid,
      lineBelow("related", lowestEnd(grid, ...good)),
      "e",
      "f",
      "g",
    );
  });

  it("aligns the lanes again after a card above got another height", () => {
    const grid = createGrid(3, heights);
    grid.show(sections);
    grid.resize("a", 420);
    for (const { index, size } of grid.titleResizes())
      grid.virtualizer.resizeItem(index, size);
    grid.virtualizer.getTotalSize();
    expectOneLineFromTheLeft(
      grid,
      lineBelow("related", lowestEnd(grid, "a", "b", "c", "d")),
      "e",
      "f",
      "g",
    );
    expect(grid.titleResizes()).toEqual([]);
  });
});
