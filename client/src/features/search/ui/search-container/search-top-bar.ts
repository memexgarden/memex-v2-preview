import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchResultKeyboard } from "./search-result-keyboard";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import type { SearchPerformanceTrigger } from "@app/common/features/search-performance/types";
import type { SearchPostInitialLoads } from "./search-post-initial-loads";
import type { SearchLogicState } from "./search-logic-types";
import { shouldEnableSearchRerank } from "@app/common/features/search/utils";
import type {
  FilterSectionKey,
  FilterSidebarGroupKey,
} from "./filter-sidebar-model";

/** What the top bar and mobile search read and change in the SearchLogic. */
export interface SearchTopBarContext extends Pick<
  SearchLogicCore,
  "getInputs" | "getState" | "plugins" | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    "hasUserChangedContentScope" | "lastNonPageContentScope"
  >;
  readonly clearSummarySelection: () => void;
  readonly keyboard: () => Pick<
    SearchResultKeyboard,
    "handleComposerInputKeyboardEvent"
  >;
  readonly setQuery: (query: string) => void;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    "persistDashboardFilterSidebarState" | "persistDashboardSearchState"
  >;
  readonly runLatestFilterSidebarSearchAfterUiPaint: (
    runSearch: () => Promise<void>,
  ) => Promise<void>;
  readonly loadContent: (options?: {
    reuseSearchSession?: boolean;
    performance?: SearchPerformanceTrigger;
  }) => Promise<void>;
  readonly postInitial: () => Pick<
    SearchPostInitialLoads,
    "releaseDeferredFilterSidebarData"
  >;
}

/** The draft query, the search mode, the mobile search bar and the filter section folding. */
export function createSearchTopBar(ctx: SearchTopBarContext) {
  const setDraftQuery = (draftQuery: string) => {
    if (ctx.getState().draftQuery === draftQuery) {
      return;
    }

    ctx.clearSummarySelection();
    ctx.setState({ draftQuery, selectedIndex: undefined });
  };

  const setDashboardMobileSearchState = (
    dashboardMobileSearchState: SearchLogicState["dashboardMobileSearchState"],
  ) => {
    if (
      ctx.getState().dashboardMobileSearchState === dashboardMobileSearchState
    ) {
      return;
    }

    ctx.setState({ dashboardMobileSearchState });
  };

  const openDashboardMobileSearch = () => {
    setDashboardMobileSearchState("expanded");
  };

  const collapseDashboardMobileSearch = () => {
    if (ctx.getState().dashboardMobileSearchState !== "expanded") {
      return;
    }

    setDashboardMobileSearchState("collapsed");
  };

  /** Keys in the dashboard top bar input; ArrowDown into the results blurs it. */
  const handleTopBarSearchInputKeyDown = (
    event: KeyboardEvent,
    inputElement: HTMLInputElement,
  ): void => {
    const handled = ctx.keyboard().handleComposerInputKeyboardEvent(event);
    if (event.key !== "ArrowDown") {
      return;
    }
    if (handled instanceof Promise) {
      void handled.then((result) => {
        if (result === true) {
          inputElement.blur();
        }
      });
      return;
    }
    if (handled === true) {
      inputElement.blur();
    }
  };

  const handleDashboardMobileSearchFrameBlur = (params: {
    isExpanded: boolean;
    frameElement: HTMLElement;
    nextFocusedElement: EventTarget | null;
    dropdownSurfaceElement: HTMLElement | null;
  }): void => {
    if (!params.isExpanded) {
      return;
    }
    const { nextFocusedElement } = params;
    if (
      nextFocusedElement instanceof Node &&
      (params.frameElement.contains(nextFocusedElement) ||
        params.dropdownSurfaceElement?.contains(nextFocusedElement) === true)
    ) {
      return;
    }
    closeOrCollapseDashboardMobileSearch();
  };

  const closeOrCollapseDashboardMobileSearch = () => {
    if (ctx.getState().dashboardMobileSearchState !== "expanded") {
      return;
    }

    setDashboardMobileSearchState(
      ctx.getState().draftQuery.trim() ? "collapsed" : "vanilla",
    );
  };

  const setSearchMode = (searchMode: SearchLogicState["searchMode"]) => {
    const isLeavingPageScope = ctx.getState().selectedContentScope === "page";
    if (ctx.getState().searchMode === searchMode && !isLeavingPageScope) {
      return;
    }

    ctx.clearSummarySelection();
    if (isLeavingPageScope) {
      ctx.runtime.hasUserChangedContentScope = true;
    }

    // Search with what the user has typed, not the last submitted query.
    ctx.setQuery(ctx.getState().draftQuery);

    const nextContentScope = isLeavingPageScope
      ? ctx.runtime.lastNonPageContentScope
      : ctx.getState().selectedContentScope;
    const isVectorSearchRequired =
      searchMode === "hybrid" && ctx.getState().query.trim() !== "";

    ctx.setState({
      searchMode,
      selectedContentScope: nextContentScope,
      isVectorSearchRequired,
    });
    ctx.persist().persistDashboardSearchState();
    const query = ctx.getState().query.trim();
    if (query.length === 0 && !isLeavingPageScope) {
      return;
    }

    void ctx.runLatestFilterSidebarSearchAfterUiPaint(() => ctx.loadContent());
  };

  const shouldEnableRerankForSearchDepth = (query: string): boolean => {
    return (
      ctx.getState().searchDepthMode === "thorough" &&
      shouldEnableSearchRerank(query)
    );
  };

  const toggleCollapsedFilterSection = (section: FilterSectionKey) => {
    ctx.plugins.filterFolding.toggleSection(section);
    ctx.postInitial().releaseDeferredFilterSidebarData();

    if (ctx.getInputs().displayContext === "dashboard") {
      ctx.persist().persistDashboardFilterSidebarState();
    }
  };

  const toggleCollapsedFilterSections = (
    sections: readonly FilterSectionKey[],
  ) => {
    ctx.plugins.filterFolding.toggleSections(sections);
    ctx.postInitial().releaseDeferredFilterSidebarData();

    if (ctx.getInputs().displayContext === "dashboard") {
      ctx.persist().persistDashboardFilterSidebarState();
    }
  };

  const toggleCollapsedFilterGroup = (group: FilterSidebarGroupKey) => {
    ctx.plugins.filterFolding.toggleGroup(group);
    ctx.postInitial().releaseDeferredFilterSidebarData();

    if (ctx.getInputs().displayContext === "dashboard") {
      ctx.persist().persistDashboardFilterSidebarState();
    }
  };

  return {
    setDraftQuery,
    setDashboardMobileSearchState,
    openDashboardMobileSearch,
    collapseDashboardMobileSearch,
    handleTopBarSearchInputKeyDown,
    handleDashboardMobileSearchFrameBlur,
    closeOrCollapseDashboardMobileSearch,
    setSearchMode,
    shouldEnableRerankForSearchDepth,
    toggleCollapsedFilterSection,
    toggleCollapsedFilterSections,
    toggleCollapsedFilterGroup,
  };
}

export type SearchTopBar = ReturnType<typeof createSearchTopBar>;
