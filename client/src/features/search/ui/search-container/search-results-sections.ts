import type { Virtualizer } from "@tanstack/react-virtual";
import type {
  SearchResultsListItem,
  SearchResultsSectionTitleItem,
} from "./search-result-types";

type SectionName = SearchResultsSectionTitleItem["section"];

/** The second title has space above it that keeps it with its own results. */
export const SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX: Record<
  SectionName,
  number
> = { good: 24, related: 40 };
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
 * are only loosely related. Without a good match that the list shows, it has
 * no sections.
 */
export function insertSearchResultsSectionTitles(
  items: SearchResultsListItem[],
  goodMatchResultIds: string[] | undefined,
  isHidden: (item: SearchResultsListItem) => boolean = () => false,
): SearchResultsListItem[] {
  if (!goodMatchResultIds?.length) return items;
  const goodIds = new Set(goodMatchResultIds);
  const isShownResult = (item: SearchResultsListItem) =>
    !("listItemType" in item) && !isHidden(item);
  const isGood = (item: SearchResultsListItem) =>
    !("listItemType" in item) && isShownResult(item) && goodIds.has(item.id);
  const firstGood = items.findIndex(isGood);
  if (firstGood < 0) return items;
  // Everything after the first related result stays below its title, also when
  // a later page brings a good match.
  const firstRelated = items.findIndex(
    (item, index) => index > firstGood && isShownResult(item) && !isGood(item),
  );
  const title = (section: SectionName): SearchResultsSectionTitleItem => ({
    listItemType: "section-title",
    section,
    laneItem: 0,
    renderKey: `section-title:${section}`,
  });
  const related = firstRelated < 0 ? items.length : firstRelated;
  return [
    ...items.slice(0, firstGood),
    title("good"),
    ...items.slice(firstGood, related),
    ...(firstRelated < 0 ? [] : [title("related")]),
    ...items.slice(related),
  ];
}

/**
 * A title takes one item in each lane of the grid, so that the cards below it
 * start on one line.
 */
export const spreadSectionTitle = (
  item: SearchResultsListItem,
  laneCount: number,
): SearchResultsListItem[] =>
  isSearchResultsSectionTitle(item)
    ? Array.from({ length: laneCount }, (_, laneItem) => ({
        ...item,
        laneItem,
        renderKey: `${item.renderKey}:${laneItem}`,
      }))
    : [item];

type LaneEnds = ReadonlyMap<number, number>;

/** The height that makes a title end on one line with those of other lanes. */
function sectionTitleSize(
  laneEnds: LaneEnds,
  lane: number,
  gapPx: number,
  section: SectionName,
): number {
  const startOf = (end: number | undefined) => (end == null ? 0 : end + gapPx);
  const line = Math.max(0, ...[...laneEnds.values()].map(startOf));
  return (
    line +
    SEARCH_RESULTS_SECTION_TITLE_HEIGHT_PX[section] +
    lane * LANE_ORDER_OFFSET_PX -
    startOf(laneEnds.get(lane))
  );
}

/**
 * Places the titles, and the cards below them, from the item at `from` on. The
 * virtualizer keeps the lane that each position in the list had, also for other
 * results. It forgets the lanes from a position on when the list ends there.
 */
export function placeSectionTitles(params: {
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>;
  items: Array<SearchResultsListItem | undefined>;
  from: number;
}): void {
  const { virtualizer, items, from } = params;
  const { lanes, gap } = virtualizer.options;
  const layOutUntil = (count: number) => {
    virtualizer.setOptions({ ...virtualizer.options, count });
    virtualizer.getTotalSize();
  };
  layOutUntil(from);
  for (let index = from; index < items.length; index += 1) {
    const item = items[index];
    if (!isSearchResultsSectionTitle(item) || item.laneItem !== 0) continue;
    layOutUntil(index);
    const laneEnds = new Map<number, number>();
    for (const { lane, end } of virtualizer.measurementsCache)
      laneEnds.set(lane, end);
    // The virtualizer gives each title the shortest lane that is left.
    const shortestFirst = Array.from({ length: lanes }, (_, lane) => lane).sort(
      (left, right) =>
        (laneEnds.get(left) ?? -1) - (laneEnds.get(right) ?? -1) ||
        left - right,
    );
    layOutUntil(index + lanes);
    shortestFirst.forEach((lane, laneItem) =>
      virtualizer.resizeItem(
        index + laneItem,
        sectionTitleSize(laneEnds, lane, gap, item.section),
      ),
    );
    layOutUntil(index);
  }
  layOutUntil(items.length);
}

/** The first position whose lane can have changed, or undefined for none. */
export function firstMovedItem(
  previousKeys: string[],
  keys: string[],
): number | undefined {
  const moved = Array.from(
    { length: Math.max(previousKeys.length, keys.length) },
    (_, index) => index,
  ).find((index) => previousKeys[index] !== keys[index]);
  return moved == null ? undefined : Math.min(moved, keys.length);
}

/** The keys of the results above the last title, and of the title itself. */
export const getSectionKeys = (
  items: Array<SearchResultsListItem | undefined>,
  getKey: (item: SearchResultsListItem) => string,
): string[] =>
  items
    .slice(0, items.findLastIndex(isSearchResultsSectionTitle) + 1)
    .map((item) => (item == null ? "" : getKey(item)));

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
  const laneEnds = new Map<number, number>();
  let aboveTitle = new Map(laneEnds);
  const resizes: Array<{ index: number; size: number }> = [];
  const lastTitle = items.findLastIndex(isSearchResultsSectionTitle);
  for (let index = 0; index <= lastTitle; index += 1) {
    const measurement = measurements[index];
    if (measurement == null) break;
    const item = items[index];
    if (isSearchResultsSectionTitle(item)) {
      if (item.laneItem === 0) aboveTitle = new Map(laneEnds);
      const size = sectionTitleSize(
        aboveTitle,
        measurement.lane,
        gapPx,
        item.section,
      );
      if (Math.abs(size - measurement.size) > 0.5)
        resizes.push({ index, size });
    }
    laneEnds.set(measurement.lane, measurement.end);
  }
  return resizes;
}
