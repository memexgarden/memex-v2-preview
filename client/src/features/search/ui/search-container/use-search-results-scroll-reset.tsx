import type { SearchLogicState } from "./search-logic-types";
import { useResultsScroll } from "./mount-layout";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { useEffect, useRef } from "react";

type UseSearchResultsScrollResetInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  "state" | "innerViewLogic" | "scrollContainerRef" | "logic"
>;
export const useSearchResultsScrollReset = ({
  props,
  state,
  innerViewLogic,
  scrollContainerRef,
  logic,
}: UseSearchResultsScrollResetInputs) => {
  const previousActiveSearchSessionIdRef = useRef<
    SearchLogicState["activeSearchSessionId"]
  >(state.activeSearchSessionId);
  const canFadeDashboardBrandFromScroll =
    props.isUnifiedComposerActive !== false && state.viewMode === "grid";
  const { handleSearchResultsScroll, hasScrolled, resetScroll } =
    useResultsScroll(
      innerViewLogic.scrollHost,
      canFadeDashboardBrandFromScroll,
      props.onSearchResultsScrolledChange,
      props.onSearchResultsScrollTopChange,
    );
  // Effect: scroll position of the results container, reset to the top when a search session ends.
  useEffect(() => {
    const previousActiveSearchSessionId =
      previousActiveSearchSessionIdRef.current;
    previousActiveSearchSessionIdRef.current = state.activeSearchSessionId;
    if (
      previousActiveSearchSessionId == null ||
      state.activeSearchSessionId != null
    ) {
      return;
    }
    const scrollContainer = scrollContainerRef.current;
    if (scrollContainer == null || !hasScrolled(scrollContainer)) {
      return;
    }
    logic.clearPendingLoadMoreRequest();
    scrollContainer.scrollTop = 0;
    resetScroll();
  }, [
    hasScrolled,
    logic,
    resetScroll,
    scrollContainerRef,
    state.activeSearchSessionId,
  ]);
  // Effect: scroll position of the results container, reset to the top when a new search (not pagination) renders results.
  useEffect(() => {
    const scrollContainer = scrollContainerRef.current;
    if (
      state.resultsScrollResetSearchId === 0 ||
      scrollContainer == null ||
      !hasScrolled(scrollContainer)
    ) {
      return;
    }
    logic.clearPendingLoadMoreRequest();
    scrollContainer.scrollTop = 0;
    resetScroll();
  }, [
    hasScrolled,
    logic,
    resetScroll,
    scrollContainerRef,
    state.resultsScrollResetSearchId,
  ]);
  return { handleSearchResultsScroll };
};
