import { Virtualizer } from "@tanstack/react-virtual";
import { describe, expect, it } from "vitest";
import type { SearchResultsListItem } from "./search-result-types";
import {
  SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX,
  estimateSectionTitleHeight,
  getSectionLayoutKey,
  getSectionTitleResizes,
  insertSearchResultsSectionTitles,
  isSearchResultsSectionTitle,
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

function layOut(
  items: SearchResultsListItem[],
  laneCount: number,
  heights: Record<string, number>,
) {
  const cardHeight = (index: number) => {
    const item = items[index];
    return "id" in item ? heights[item.id] : 0;
  };
  const estimateSize = (index: number): number =>
    isSearchResultsSectionTitle(items[index])
      ? estimateSectionTitleHeight({
          items,
          index,
          laneCount,
          gapPx: GAP_PX,
          estimateSize,
        })
      : cardHeight(index);
  const virtualizer = new Virtualizer<Element, Element>({
    count: items.length,
    lanes: laneCount,
    gap: GAP_PX,
    laneAssignmentMode: "estimate",
    initialRect: { width: 800, height: 10_000 },
    getScrollElement: () => null,
    scrollToFn: () => undefined,
    observeElementRect: () => undefined,
    observeElementOffset: () => undefined,
    getItemKey: (index) => names(items)[index] + String(index),
    estimateSize,
  });
  virtualizer.getTotalSize();
  const place = () =>
    items.map((item, index) => {
      const { lane, start, end, size } = virtualizer.measurementsCache[index];
      return { name: names([item])[0], lane, start, end, size };
    });
  return { virtualizer, place };
}

describe("insertSearchResultsSectionTitles", () => {
  it("puts a title before each group", () => {
    expect(
      names(
        insertSearchResultsSectionTitles(
          results("a", "b", "c", "d"),
          ["a", "b"],
          1,
        ),
      ),
    ).toEqual(["[good]", "a", "b", "[related]", "c", "d"]);
  });

  it("keeps a good match of a later page below the related results", () => {
    expect(
      names(
        insertSearchResultsSectionTitles(results("a", "b", "c"), ["a", "c"], 1),
      ),
    ).toEqual(["[good]", "a", "[related]", "b", "c"]);
  });

  it("shows one title while every result is a good match", () => {
    expect(
      names(insertSearchResultsSectionTitles(results("a", "b"), ["a", "b"], 1)),
    ).toEqual(["[good]", "a", "b"]);
  });

  it("shows no title without a good match", () => {
    const items = results("a", "b");
    expect(insertSearchResultsSectionTitles(items, [], 1)).toBe(items);
    expect(insertSearchResultsSectionTitles(items, undefined, 1)).toBe(items);
    expect(insertSearchResultsSectionTitles(items, ["gone"], 1)).toBe(items);
  });

  it("gives no title to a group whose results the list hides", () => {
    const items = results("note", "a", "b");
    const isNote = (item: SearchResultsListItem) =>
      "id" in item && item.id === "note";
    expect(insertSearchResultsSectionTitles(items, ["note"], 1, isNote)).toBe(
      items,
    );
    expect(
      names(
        insertSearchResultsSectionTitles(
          results("a", "note", "b"),
          ["a", "b"],
          1,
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
      names(insertSearchResultsSectionTitles([first, promo, second], ["a"], 1)),
    ).toEqual(["[good]", "a", "twitter-install-promo", "[related]", "b"]);
  });
});

describe("getSectionLayoutKey", () => {
  const key = (...args: Parameters<typeof insertSearchResultsSectionTitles>) =>
    getSectionLayoutKey(insertSearchResultsSectionTitles(...args), (item) =>
      "id" in item ? item.id : item.renderKey,
    );

  it("changes with the results above a title, not with those below it", () => {
    const current = key(results("a", "b", "c"), ["a"], 2);
    expect(key(results("a", "b", "c", "d"), ["a"], 2)).toBe(current);
    expect(key(results("x", "b", "c"), ["x"], 2)).not.toBe(current);
    expect(key(results("a", "b", "c"), ["a", "b"], 2)).not.toBe(current);
    expect(key(results("a", "b", "c"), undefined, 2)).toBe("");
  });
});

describe("section titles in the grid", () => {
  const heights = { a: 300, b: 120, c: 210, d: 80, e: 90, f: 70, g: 60, h: 50 };
  const items = insertSearchResultsSectionTitles(
    results("a", "b", "c", "d", "e", "f", "g", "h"),
    ["a", "b", "c", "d"],
    3,
  );

  it("starts the cards below each title on one line, from the left", () => {
    const placed = layOut(items, 3, heights).place();
    const byName = (name: string) =>
      placed.filter((item) => item.name === name);
    const cards = (...ids: string[]) => ids.map((id) => byName(id)[0]);

    expect(byName("[good]").map(({ lane }) => lane)).toEqual([0, 1, 2]);
    expect(cards("a", "b", "c").map(({ lane }) => lane)).toEqual([0, 1, 2]);
    for (const { start } of cards("a", "b", "c"))
      expect(start).toBeCloseTo(
        SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX.good + GAP_PX,
        1,
      );

    const lowestGoodCard = Math.max(
      ...cards("a", "b", "c", "d").map(({ end }) => end),
    );
    expect(new Set(byName("[related]").map(({ lane }) => lane)).size).toBe(3);
    expect(cards("e", "f", "g").map(({ lane }) => lane)).toEqual([0, 1, 2]);
    for (const { start } of cards("e", "f", "g"))
      expect(start).toBeCloseTo(
        lowestGoodCard +
          GAP_PX +
          SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX.related +
          GAP_PX,
        1,
      );
  });

  it("aligns the lanes when there are fewer good matches than lanes", () => {
    const placed = layOut(
      insertSearchResultsSectionTitles(results("a", "e", "f", "g"), ["a"], 3),
      3,
      heights,
    ).place();
    const starts = placed
      .filter(({ name }) => ["e", "f", "g"].includes(name))
      .map(({ start }) => Math.round(start));
    expect(new Set(starts).size).toBe(1);
  });

  it("aligns the lanes again after a card above got another height", () => {
    const { virtualizer, place } = layOut(items, 3, heights);
    virtualizer.resizeItem(names(items).indexOf("a"), 420);
    virtualizer.getTotalSize();
    getSectionTitleResizes({
      items,
      measurements: virtualizer.measurementsCache,
      gapPx: GAP_PX,
    }).forEach(({ index, size }) => virtualizer.resizeItem(index, size));
    virtualizer.getTotalSize();
    const starts = place()
      .filter(({ name }) => ["e", "f", "g"].includes(name))
      .map(({ start }) => Math.round(start));
    expect(new Set(starts).size).toBe(1);
    expect(
      getSectionTitleResizes({
        items,
        measurements: virtualizer.measurementsCache,
        gapPx: GAP_PX,
      }),
    ).toEqual([]);
  });
});
