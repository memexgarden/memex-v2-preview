import type { SearchStreamEvent } from "@app/common/features/cloud-functions/services/types";
import type { SearchResultEntity } from "../../types";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchSnippet } from "./search-logic-types";

type SearchStreamResultsMeta = Extract<
  SearchStreamEvent,
  { type: "results" }
>["meta"];

/** What a page of streamed results reads and changes in the SearchLogic. */
export interface StreamedResultsPageDeps extends Pick<
  SearchLogicCore,
  "getState" | "setState"
> {
  removePendingSearchEntriesForResultIds(resultIds: string[]): void;
}

/**
 * Writes one page of streamed results into the state: the first page replaces
 * the results, a later page appends the results that are not shown yet.
 * Returns the results that the page shows and the ids it left out as
 * duplicates.
 */
export function applyStreamedResultsPage(input: {
  deps: StreamedResultsPageDeps;
  mode: "replace" | "append";
  searchId: number;
  processed: {
    results: SearchResultEntity[];
    snippets: Record<string, SearchSnippet[]>;
  };
  meta: SearchStreamResultsMeta;
  hasMore: boolean;
  isBrowsePage: boolean;
}): { displayedResults: SearchResultEntity[]; duplicateResultIds: string[] } {
  const { deps, processed, meta, hasMore } = input;
  let displayedResults = processed.results;
  let duplicateResultIds: string[] = [];

  if (input.mode === "replace") {
    deps.setState({
      ...(input.isBrowsePage
        ? {
            loadState: "success",
            errorMessage: null,
          }
        : {}),
      filteredResults: processed.results,
      snippets: processed.snippets,
      selectedIndex: undefined,
      resultsScrollResetSearchId: input.searchId,
      canLoadMore: hasMore,
      activeSearchSessionId: meta?.searchSessionId,
      activeSearchNextOffset: meta?.nextOffset,
      goodMatchResultIds: meta?.goodMatchResultIds,
      searchQualityWarning: meta?.searchQualityWarning,
      searchPaginationWarning: meta?.searchPaginationWarning,
    });
    deps.removePendingSearchEntriesForResultIds(
      processed.results.map((result) => result.id),
    );
  } else {
    if (processed.results.length === 0) {
      deps.setState({
        canLoadMore: hasMore,
        loadMoreState: "success",
        activeSearchNextOffset:
          meta?.nextOffset ?? deps.getState().activeSearchNextOffset,
      });
    } else {
      const existingResultIds = new Set(
        deps.getState().filteredResults.map((result) => result.id),
      );
      const dedupedResults = processed.results.filter(
        (result) => !existingResultIds.has(result.id),
      );
      displayedResults = dedupedResults;
      duplicateResultIds = processed.results
        .filter((result) => existingResultIds.has(result.id))
        .map((result) => result.id);
      deps.setState({
        filteredResults: [
          ...deps.getState().filteredResults,
          ...dedupedResults,
        ],
        // Good matches come first, so a later page only continues them.
        goodMatchResultIds: deps.getState().goodMatchResultIds?.length
          ? [
              ...(deps.getState().goodMatchResultIds ?? []),
              ...(meta?.goodMatchResultIds ?? []),
            ]
          : undefined,
        snippets: {
          ...deps.getState().snippets,
          ...processed.snippets,
        },
        canLoadMore: hasMore,
        loadMoreState: "success",
        activeSearchSessionId:
          meta?.searchSessionId ?? deps.getState().activeSearchSessionId,
        activeSearchNextOffset:
          meta?.nextOffset ?? deps.getState().activeSearchNextOffset,
      });
      deps.removePendingSearchEntriesForResultIds(
        dedupedResults.map((result) => result.id),
      );
    }
  }
  return { displayedResults, duplicateResultIds };
}
