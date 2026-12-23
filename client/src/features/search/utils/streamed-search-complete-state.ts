import type { SearchContentMeta } from "@app/common/features/cloud-functions/services/types";
import type { SearchLogicState } from "../ui/search-container/search-logic-types";

/** The state changes for the `complete` event of a streamed search. */
export function buildStreamedSearchCompleteState(input: {
  mode: "replace" | "append";
  isBrowsePage: boolean;
  hasProcessedInitialResults: boolean;
  meta: SearchContentMeta | undefined;
  limit: number;
  pendingAnnotationHydrationCount: number;
  hasAnnotationHydrationError: boolean;
}): Partial<SearchLogicState> {
  const { meta } = input;
  const nextState: Partial<SearchLogicState> = {};
  if (input.mode === "replace" && !input.isBrowsePage) {
    nextState.loadState = "success";
    nextState.errorMessage = null;
    nextState.canLoadMore =
      meta?.hasMore ?? (meta?.returnedCount ?? 0) >= input.limit;
    nextState.activeSearchSessionId = meta?.searchSessionId;
    nextState.activeSearchNextOffset = meta?.nextOffset;
    nextState.searchQualityWarning = meta?.searchQualityWarning;
    nextState.searchPaginationWarning = meta?.searchPaginationWarning;

    if (!input.hasProcessedInitialResults) {
      nextState.filteredResults = [];
      nextState.snippets = {};
      nextState.selectedIndex = undefined;
    }
  }

  if (input.pendingAnnotationHydrationCount === 0) {
    nextState.annotationHydrationState = input.hasAnnotationHydrationError
      ? "partial-error"
      : "success";
  }
  return nextState;
}
