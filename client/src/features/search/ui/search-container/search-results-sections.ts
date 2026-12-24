import type {
  SearchResultsListItem,
  SearchResultsSectionTitleItem,
} from "./search-result-types";

export const SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX = 28;
/**
 * Makes the lanes below a title differ by less than a pixel, so that the
 * virtualizer, which fills the shortest lane first, fills them from the left.
 */
const LANE_ORDER_OFFSET_PX = 0.01;

export const isSearchResultsSectionTitle = (
  item: SearchResultsListItem | undefined,
): item is SearchResultsSectionTitleItem =>
  item != null &&
  "listItemType" in item &&
  item.listItemType === "section-title";

/**
 * Puts the section titles before the good matches and before the results that
 * are only loosely related. A title takes one item per grid lane. Without a
 * good match the list has no sections.
 */
export function insertSearchResultsSectionTitles(
  items: SearchResultsListItem[],
  goodMatchResultIds: string[] | undefined,
  laneCount: number,
): SearchResultsListItem[] {
  if (!goodMatchResultIds?.length) return items;
  const goodIds = new Set(goodMatchResultIds);
  const isGood = (item: SearchResultsListItem) =>
    !("listItemType" in item) && goodIds.has(item.id);
  const firstGood = items.findIndex(isGood);
  if (firstGood < 0) return items;
  // Everything after the first related result stays below its title, also when
  // a later page brings a good match.
  const firstRelated = items.findIndex(
    (item, index) =>
      index > firstGood && !("listItemType" in item) && !isGood(item),
  );
  const titles = (
    section: SearchResultsSectionTitleItem["section"],
  ): SearchResultsSectionTitleItem[] =>
    Array.from({ length: laneCount }, (_, laneItem) => ({
      listItemType: "section-title",
      section,
      laneItem,
      renderKey: `section-title:${section}:${laneItem}`,
    }));
  const related = firstRelated < 0 ? items.length : firstRelated;
  return [
    ...items.slice(0, firstGood),
    ...titles("good"),
    ...items.slice(firstGood, related),
    ...(firstRelated < 0 ? [] : titles("related")),
    ...items.slice(related),
  ];
}

/**
 * Changes when a title moves or the results above it change. The virtualizer
 * keeps the lane of each position in the list, so without a new layout a title
 * would take the lanes that the previous results had there.
 */
export function getSectionLayoutKey(
  items: Array<SearchResultsListItem | undefined>,
  getKey: (item: SearchResultsListItem) => string,
): string {
  return items
    .slice(0, items.findLastIndex(isSearchResultsSectionTitle) + 1)
    .map((item) => (item == null ? "" : getKey(item)))
    .join("|");
}

type PlacedItem = { lane: number; end: number };

function sectionTitleSize(
  laneEnds: ReadonlyMap<number, PlacedItem>,
  lane: number,
  gapPx: number,
): number {
  const startOf = (end: number | undefined) => (end == null ? 0 : end + gapPx);
  const line = Math.max(
    0,
    ...[...laneEnds.values()].map(({ end }) => startOf(end)),
  );
  return (
    line +
    SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX +
    lane * LANE_ORDER_OFFSET_PX -
    startOf(laneEnds.get(lane)?.end)
  );
}

/**
 * The height that makes each lane end on one line below the title at `index`.
 * Places the items above as the virtualizer does on its first pass.
 */
export function estimateSectionTitleHeight(params: {
  items: Array<SearchResultsListItem | undefined>;
  index: number;
  laneCount: number;
  gapPx: number;
  estimateSize: (index: number) => number;
}): number {
  const { items, index, laneCount, gapPx } = params;
  const laneEnds = new Map<number, PlacedItem & { index: number }>();
  let aboveTitle = new Map(laneEnds);
  for (let current = 0; current <= index; current += 1) {
    const item = items[current];
    const isTitle = isSearchResultsSectionTitle(item);
    if (isTitle && item.laneItem === 0) aboveTitle = new Map(laneEnds);
    const shortest =
      laneEnds.size === laneCount
        ? [...laneEnds.values()].sort(
            (left, right) => left.end - right.end || left.index - right.index,
          )[0]
        : undefined;
    const lane = shortest?.lane ?? current % laneCount;
    const size = isTitle
      ? sectionTitleSize(aboveTitle, lane, gapPx)
      : params.estimateSize(current);
    if (current === index) return size;
    laneEnds.set(lane, {
      lane,
      index: current,
      end: (shortest == null ? 0 : shortest.end + gapPx) + size,
    });
  }
  return SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX;
}

/**
 * The titles whose lanes no longer end on one line, because a card above got
 * another height after the virtualizer placed it.
 */
export function getSectionTitleResizes(params: {
  items: Array<SearchResultsListItem | undefined>;
  measurements: Array<{ lane: number; size: number; end: number }>;
  gapPx: number;
}): Array<{ index: number; size: number }> {
  const { items, measurements, gapPx } = params;
  const laneEnds = new Map<number, PlacedItem>();
  let aboveTitle = new Map(laneEnds);
  const resizes: Array<{ index: number; size: number }> = [];
  const lastTitle = items.findLastIndex(isSearchResultsSectionTitle);
  for (let index = 0; index <= lastTitle; index += 1) {
    const measurement = measurements[index];
    if (measurement == null) break;
    const item = items[index];
    if (isSearchResultsSectionTitle(item)) {
      if (item.laneItem === 0) aboveTitle = new Map(laneEnds);
      const size = sectionTitleSize(aboveTitle, measurement.lane, gapPx);
      if (Math.abs(size - measurement.size) > 0.5)
        resizes.push({ index, size });
    }
    laneEnds.set(measurement.lane, measurement);
  }
  return resizes;
}
