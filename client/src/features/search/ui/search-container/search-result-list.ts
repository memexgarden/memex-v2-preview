import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchResultSelection } from "./search-result-selection";
import type {
  SearchResultsGlobalState,
  SearchResultGridNavigationItem,
} from "./search-logic-types";
import type { SearchResultEntity } from "../../types";
import { buildPendingSearchResultsFromEntries } from "./pending-search-entry-results";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import { isMemexDashboardPage } from "@/features/core/utils/memex-url-utils";
import { isPersistedContentEntity } from "../../utils/search-result-entities";
import type { CommittedSearchResults } from "./search-performance-tracker";
import { preloadResultCardModulesInBackground } from "@/features/core/live/ui/lazy-ui-modules";
import { waitForNextPaint } from "@/features/core/utils/wait-for-next-paint";
import {
  areStringArraysEqual,
  areGridNavigationItemsEqual,
} from "./navigation-equality";

/** What the result list reads and changes in the SearchLogic. */
export interface SearchResultListContext extends Pick<
  SearchLogicCore,
  | "deps"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "searchPerformance"
  | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "activeSearchStreams"
    | "containerElementBinding"
    | "observedContainerElement"
    | "warmUpSearchInFlight"
  >;
  readonly selection: () => Pick<SearchResultSelection, "getSelectionState">;
}

/** Combines pending and search results, preloads result cards and reports the committed results. */
export function createSearchResultList(ctx: SearchResultListContext) {
  let isWaitingForFirstResultsPaint = false;
  let hasScheduledResultCardPreload = false;

  const getPendingSearchResults = (
    state = ctx.getState(),
    props = ctx.getInputs(),
    globalState: SearchResultsGlobalState = ctx.deps.globalLogic.state,
  ): SearchResultEntity[] =>
    buildPendingSearchResultsFromEntries({
      pendingEntries: globalState.pendingSearchEntries,
      filteredResults: state.filteredResults,
      contentEntities: globalState.contentEntities,
      scopedContentEntityIds: props.contentEntitySet?.ids,
      currentContentEntity:
        props.displayContext === "dashboard"
          ? undefined
          : resolveCurrentContentEntity(globalState),
    });

  const getAllResults = (
    state = ctx.getState(),
    props = ctx.getInputs(),
    globalState: SearchResultsGlobalState = ctx.deps.globalLogic.state,
  ): SearchResultEntity[] => {
    const isOverlaySelect = props.displayContext === "overlay-select";
    const shouldShowReferenceSearchSyntheticResults =
      isOverlaySelect || props.showReferenceSearchSyntheticResults === true;
    const shouldShowCurrentPageSyntheticResult =
      isOverlaySelect || props.showReferenceSearchCurrentPageResult === true;
    const isAgentChat =
      props.editorInstanceId?.startsWith("agent-chat-") === true;
    const isQueryEmpty = state.query.trim().length === 0;
    const pendingSearchResults = getPendingSearchResults(
      state,
      props,
      globalState,
    );
    const supplementalResultIds = new Set(
      [...pendingSearchResults].map((result) => result.id),
    );

    if (
      shouldShowReferenceSearchSyntheticResults &&
      isAgentChat &&
      isQueryEmpty &&
      !ctx.selection().getSelectionState(state, props).isSelectionViewActive
    ) {
      const fakeResults: SearchResultEntity[] = [];

      const isMemexDashboard =
        typeof window !== "undefined" &&
        isMemexDashboardPage(window.location.href);

      if (shouldShowCurrentPageSyntheticResult && !isMemexDashboard) {
        const currentPageEntity = resolveCurrentContentEntity(globalState);
        if (
          currentPageEntity &&
          isPersistedContentEntity(currentPageEntity) &&
          !supplementalResultIds.has(currentPageEntity.id)
        ) {
          fakeResults.push({
            ...currentPageEntity,
            isFake: true,
            fakeType: "add-current-page",
          });
        }
      }

      fakeResults.push({
        id: "everythingMemex",
        type: "web",
        title: "Everything you saved",
        url: "everythingMemex",
        normalized_url: "everythingMemex",
        tag_ids: [],
        created_at: Date.now(),
        updated_at: Date.now(),
        isFake: true,
        fakeType: "add-everything",
      } as SearchResultEntity);

      return [
        ...pendingSearchResults,
        ...fakeResults,
        ...state.filteredResults,
      ];
    }

    return [...pendingSearchResults, ...state.filteredResults];
  };

  const scheduleResultCardPreload = (
    committed: CommittedSearchResults,
  ): void => {
    const { displayContext } = ctx.getInputs();
    if (
      hasScheduledResultCardPreload ||
      (displayContext !== "dashboard" && displayContext !== "sidebar") ||
      ctx.runtime.containerElementBinding?.isSurfaceActive === false ||
      ctx.getSignal().aborted ||
      committed.isHoldingResults ||
      (committed.loadState !== "success" && committed.loadState !== "error")
    ) {
      return;
    }
    hasScheduledResultCardPreload = true;
    void preloadResultCardModulesInBackground({
      signal: ctx.getSignal(),
      deviceInfo: ctx.deps.globalLogic.state.deviceInfo,
      scrollRoot: ctx.runtime.observedContainerElement,
      isBusy: () =>
        ctx.runtime.activeSearchStreams.size > 0 ||
        ctx.runtime.warmUpSearchInFlight ||
        ctx.getState().loadState === "running" ||
        ctx.getState().loadMoreState === "running" ||
        ctx.runtime.containerElementBinding?.isSurfaceActive === false,
      onError: (error, context) => {
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context, errorClass: "yellow" },
        });
      },
    });
  };

  /** The results pane committed a result list: telemetry, and the paint that the search input's first focus waits for. */
  const reportCommittedSearchResults = (committed: CommittedSearchResults) => {
    ctx.searchPerformance.reportCommittedResults(committed);
    scheduleResultCardPreload(committed);
    if (
      ctx.getInputs().displayContext !== "dashboard" ||
      ctx.getState().hasPaintedFirstResults ||
      isWaitingForFirstResultsPaint ||
      committed.isHoldingResults ||
      (committed.loadState !== "success" && committed.loadState !== "error")
    ) {
      return;
    }
    const signal = ctx.getSignal();
    isWaitingForFirstResultsPaint = true;
    void waitForNextPaint(signal).then(() => {
      if (signal.aborted) {
        return;
      }
      ctx.setState({ hasPaintedFirstResults: true });
    });
  };

  const setVisibleResultIds = (visibleResultIds: string[]) => {
    if (
      areStringArraysEqual(ctx.getState().visibleResultIds, visibleResultIds)
    ) {
      return;
    }

    const currentSelectedIndex = ctx.getState().selectedIndex;
    const selectedIndex =
      currentSelectedIndex == null ||
      currentSelectedIndex < visibleResultIds.length
        ? currentSelectedIndex
        : undefined;

    ctx.setState({
      visibleResultIds,
      selectedIndex,
    });
  };

  const setGridNavigationItems = (
    gridNavigationItems: SearchResultGridNavigationItem[],
  ) => {
    if (
      areGridNavigationItemsEqual(
        ctx.getState().gridNavigationItems,
        gridNavigationItems,
      )
    ) {
      return;
    }

    ctx.setState({ gridNavigationItems });
  };

  return {
    getAllResults,
    reportCommittedSearchResults,
    setVisibleResultIds,
    setGridNavigationItems,
  };
}

export type SearchResultList = ReturnType<typeof createSearchResultList>;
