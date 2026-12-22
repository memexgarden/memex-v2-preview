import type { SearchLogicCore } from "./search-logic-core";
import type { SearchResultList } from "./search-result-list";
import type { SearchResultSelection } from "./search-result-selection";
import type { SearchResultEntity } from "../../types";
import type { SearchResultGridNavigationItem } from "./search-logic-types";

/** What the result navigation reads and changes in the SearchLogic. */
export interface SearchResultNavigationContext extends Pick<
  SearchLogicCore,
  "deps" | "getState" | "setState"
> {
  readonly resultList: () => Pick<SearchResultList, "getAllResults">;
  readonly selection: () => Pick<SearchResultSelection, "selectRangeBetween">;
  readonly loadMore: () => Promise<void>;
}

/** Moves the focus through the list and the grid lanes, and loads more results near the end of a lane. */
export function createSearchResultNavigation(
  ctx: SearchResultNavigationContext,
) {
  const getNavigableResults = (): SearchResultEntity[] => {
    if (ctx.getState().visibleResultIds.length === 0) {
      return ctx.resultList().getAllResults();
    }

    const resultsById = new Map(
      ctx
        .resultList()
        .getAllResults()
        .map((result) => [result.id, result]),
    );

    return ctx.getState().visibleResultIds.flatMap((id) => {
      const result = resultsById.get(id);
      return result ? [result] : [];
    });
  };

  const focusResultIndex = (index: number) => {
    const navigableResults = getNavigableResults();
    if (index < 0 || index >= navigableResults.length) {
      return;
    }

    if (ctx.getState().selectedIndex === index) {
      return;
    }

    ctx.setState({ selectedIndex: index });
  };

  const clearFocusedResultSelection = () => {
    if (ctx.getState().selectedIndex == null) {
      return;
    }

    ctx.setState({ selectedIndex: undefined });
  };

  const getSelectedNavigableResult = (): SearchResultEntity | undefined => {
    const { selectedIndex } = ctx.getState();
    return selectedIndex == null
      ? undefined
      : getNavigableResults()[selectedIndex];
  };

  const getSelectedNavigableResultId = (): string | undefined =>
    getSelectedNavigableResult()?.id;

  const navigateResultsByDelta = (
    delta: number,
    options?: { select?: boolean },
  ) => {
    const navigableResults = getNavigableResults();
    if (navigableResults.length === 0) {
      return;
    }

    const previousIndex = ctx.getState().selectedIndex ?? -1;
    const nextIndex =
      (previousIndex + delta + navigableResults.length) %
      navigableResults.length;

    ctx.setState({ selectedIndex: nextIndex });

    if (options?.select !== true) {
      return;
    }

    const anchorIndex = previousIndex === -1 ? nextIndex : previousIndex;
    ctx.selection().selectRangeBetween(anchorIndex, nextIndex);
  };

  const navigateGridByDirection = (
    direction: "up" | "down" | "left" | "right",
    options?: { select?: boolean },
  ) => {
    const navigableResults = getNavigableResults();
    if (navigableResults.length === 0) {
      return;
    }

    const previousIndex = ctx.getState().selectedIndex;
    if (previousIndex == null) {
      if (direction === "down" || direction === "right") {
        ctx.setState({ selectedIndex: 0 });
        const firstItem = ctx
          .getState()
          .gridNavigationItems.find((item) => item.navigationIndex === 0);
        if (firstItem != null) {
          maybeTriggerGridNavigationLoadMore(firstItem);
        }
      }
      return;
    }

    const currentItem = ctx
      .getState()
      .gridNavigationItems.find(
        (item) => item.navigationIndex === previousIndex,
      );
    if (currentItem == null) {
      return;
    }

    const nextItem =
      direction === "up" || direction === "down"
        ? getSameLaneGridNavigationItem(currentItem, direction)
        : getAdjacentLaneGridNavigationItem(currentItem, direction);
    if (nextItem == null || nextItem.navigationIndex === previousIndex) {
      return;
    }

    ctx.setState({ selectedIndex: nextItem.navigationIndex });
    maybeTriggerGridNavigationLoadMore(nextItem);

    if (options?.select === true) {
      ctx
        .selection()
        .selectRangeBetween(previousIndex, nextItem.navigationIndex);
    }
  };

  const maybeTriggerGridNavigationLoadMore = (
    item: SearchResultGridNavigationItem,
  ) => {
    if (
      !ctx.getState().canLoadMore ||
      ctx.getState().loadMoreState === "running" ||
      !isSecondLastGridNavigationItemInLane(item)
    ) {
      return;
    }

    void ctx.loadMore().catch((error) => {
      // Rule W: a failure before the stream starts is logged; stream errors after cleanup are ignored.
      ctx.deps.services.logger.error(
        "Failed to load more search results from grid navigation",
        { error },
      );
    });
  };

  const isSecondLastGridNavigationItemInLane = (
    item: SearchResultGridNavigationItem,
  ): boolean => {
    const laneItems = ctx
      .getState()
      .gridNavigationItems.filter((laneItem) => laneItem.lane === item.lane)
      .sort((a, b) => a.start - b.start || a.virtualIndex - b.virtualIndex);
    const itemIndex = laneItems.findIndex(
      (laneItem) => laneItem.navigationIndex === item.navigationIndex,
    );

    return itemIndex === laneItems.length - 2;
  };

  const getSameLaneGridNavigationItem = (
    currentItem: SearchResultGridNavigationItem,
    direction: "up" | "down",
  ): SearchResultGridNavigationItem | undefined => {
    const sameLaneItems = ctx
      .getState()
      .gridNavigationItems.filter(
        (item) =>
          item.lane === currentItem.lane &&
          item.navigationIndex !== currentItem.navigationIndex,
      );

    if (direction === "up") {
      return sameLaneItems
        .filter((item) => item.start < currentItem.start)
        .sort(
          (a, b) => b.start - a.start || b.virtualIndex - a.virtualIndex,
        )[0];
    }

    return sameLaneItems
      .filter((item) => item.start > currentItem.start)
      .sort((a, b) => a.start - b.start || a.virtualIndex - b.virtualIndex)[0];
  };

  const getAdjacentLaneGridNavigationItem = (
    currentItem: SearchResultGridNavigationItem,
    direction: "left" | "right",
  ): SearchResultGridNavigationItem | undefined => {
    const targetLane =
      direction === "left" ? currentItem.lane - 1 : currentItem.lane + 1;

    return ctx
      .getState()
      .gridNavigationItems.filter((item) => item.lane === targetLane)
      .map((item) => ({
        item,
        overlap:
          Math.min(currentItem.end, item.end) -
          Math.max(currentItem.start, item.start),
        centerDistance: Math.abs(currentItem.center - item.center),
      }))
      .filter(({ overlap }) => overlap > 0)
      .sort(
        (a, b) =>
          b.overlap - a.overlap ||
          a.centerDistance - b.centerDistance ||
          a.item.start - b.item.start ||
          a.item.virtualIndex - b.item.virtualIndex,
      )[0]?.item;
  };

  const navigateDown = (options?: { select?: boolean }) => {
    if (ctx.getState().viewMode === "grid") {
      navigateGridByDirection("down", options);
      return;
    }

    navigateResultsByDelta(1, options);
  };

  const navigateUp = (options?: { select?: boolean }) => {
    if (ctx.getState().viewMode === "grid") {
      navigateGridByDirection("up", options);
      return;
    }

    navigateResultsByDelta(-1, options);
  };

  const navigateLeft = (options?: { select?: boolean }) => {
    if (ctx.getState().viewMode !== "grid") {
      return;
    }

    navigateGridByDirection("left", options);
  };

  const navigateRight = (options?: { select?: boolean }) => {
    if (ctx.getState().viewMode !== "grid") {
      return;
    }

    navigateGridByDirection("right", options);
  };

  return {
    getNavigableResults,
    focusResultIndex,
    clearFocusedResultSelection,
    getSelectedNavigableResult,
    getSelectedNavigableResultId,
    navigateDown,
    navigateUp,
    navigateLeft,
    navigateRight,
  };
}

export type SearchResultNavigation = ReturnType<
  typeof createSearchResultNavigation
>;
