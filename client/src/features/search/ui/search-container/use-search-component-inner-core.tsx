import { SearchFilterSelectionLogic } from "./search-filter-selection-logic";
import { DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX } from "./layout";
import { SearchLogic } from "./logic";
import { type SearchLogicProps } from "./search-logic-types";
import { SearchComponentInnerViewLogic } from "./search-component-inner-view-logic";
import type { SearchComponentInnerProps } from "./search-component-props";
import { SearchContentEntitiesLogic } from "./search-content-entities-logic";
import { getContentEntitySetEntityReadinessKey } from "./search-content-entity-set";
import { SearchResultsPaneInputsLogic } from "./search-results-pane-inputs-logic";
import { useDomHost } from "@/features/core/logic/dom-host";
import { useLogic } from "@/features/core/logic/use-logic";
import type { MemexEditorRef } from "@/features/editor/types";
import { AiSearchSetupRequestLogic } from "./ai-search-setup-request-logic";
import { getDashboardLoadBenchmark } from "@/features/core/utils/dashboard-load-benchmark";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { useRef } from "react";

type UseSearchComponentInnerCoreInputs = { props: SearchComponentInnerProps };
export const useSearchComponentInnerCore = ({
  props,
}: UseSearchComponentInnerCoreInputs) => {
  const globalState = useLogicState(props.globalLogic);
  const settingsState = useLogicState(props.globalLogic.plugins.settings);
  const pendingSearchEntries = globalState.pendingSearchEntries;
  const savingContentEntityIds = globalState.savingContentEntityIds;
  const globalCurrentContentEntityId = globalState.currentContentEntity;
  const saveContentBulkImportProgress =
    globalState.saveContentBulkImportProgress;
  const externalAgentLaunchProvider =
    settingsState.settings?.aiChat.config.externalAgentLaunchPreference
      ?.provider;
  const benchmark = getDashboardLoadBenchmark();
  const shouldUseCustomInPageDateTimePicker = props.shadowRoot != null;
  const shouldHideSearchChrome = props.hideSearchChrome === true;
  const logicInputs7: ConstructorParameters<
    typeof SearchComponentInnerViewLogic
  >[0]["initialInputs"] = {
    persistence: props.bgModules.searchPersistence,
    initialDashboardSearchComposerOverlayHeight:
      DASHBOARD_SEARCH_COMPOSER_OVERLAY_HEIGHT_PX,
    initialFocusRequestKey: props.focusSearchInputRequestKey,
  };
  const { logic: innerViewLogic, state: innerViewState } = useLogic({
    LogicClass: SearchComponentInnerViewLogic,
    deps: {},
    initialInputs: logicInputs7,
  });
  const ownedSelectionController = innerViewState.ownedSelectionController;
  const selectionController =
    props.selectionController ?? ownedSelectionController;
  const effectiveAvailableViews = props.globalViews;
  const contentEntitySetIdsKey = props.contentEntitySet?.ids.join("\0");
  // Read the cache only for a set: a read of the map alone follows the map.
  const contentEntitySetEntityReadinessKey = props.contentEntitySet
    ? getContentEntitySetEntityReadinessKey(
        props.contentEntitySet.ids,
        globalState.contentEntities,
      )
    : undefined;
  const { services, bgModules, globalLogic, ...searchInputProps } = props;
  const searchLogicProps: SearchLogicProps = {
    ...searchInputProps,
    contentEntitySetEntityReadinessKey,
    initialDashboardSourceFilter:
      props.externalViewFilterSeed != null
        ? {
            type: "view",
            view: props.externalViewFilterSeed.view,
          }
        : undefined,
    globalState: {
      hasAuthSession: props.hasAuthSession,
    },
    selectionController,
    twitterBotDashboardViewer: props.twitterBotDashboardViewer,
    availableViews: effectiveAvailableViews,
  };
  const logicInputs8: ConstructorParameters<
    typeof SearchLogic
  >[0]["initialInputs"] = searchLogicProps;
  const { logic, state } = useLogic({
    LogicClass: SearchLogic,
    deps: { services, bgModules, globalLogic },
    inputs: logicInputs8,
  });
  // A signed-out visitor of a shared view cannot set up the server.
  const aiSearchSetupWarning =
    props.hasAuthSession === true &&
    props.displayContext === "dashboard" &&
    props.sharedSearchScope == null
      ? state.searchQualityWarning
      : undefined;
  const { logic: aiSearchSetup, state: aiSearchSetupState } = useLogic({
    LogicClass: AiSearchSetupRequestLogic,
    deps: {},
    inputs: { warning: aiSearchSetupWarning },
  });
  const {
    logic: resultsPaneInputsLogic,
    state: { resultsQuery },
  } = useLogic({
    LogicClass: SearchResultsPaneInputsLogic,
    deps: { searchLogic: logic },
  });
  const {
    state: { contentEntitiesById: contentEntities },
  } = useLogic({
    LogicClass: SearchContentEntitiesLogic,
    deps: { globalLogic, selectionController, searchLogic: logic },
  });
  // The cache entries the results list reads outside the result cards.
  const resultsGlobalState = {
    pendingSearchEntries,
    currentContentEntity: globalCurrentContentEntityId,
    contentEntities,
  };
  const { logic: filterSelectionLogic } = useLogic({
    LogicClass: SearchFilterSelectionLogic,
    deps: {
      searchLogic: logic,
    },
    inputs: {
      externalViewFilterSeed: props.externalViewFilterSeed,
      externalLibrarySourceSeed: props.externalLibrarySourceSeed,
      externalSearchResetSeed: props.externalSearchResetSeed,
      onOpenViewsEditor: props.onOpenViewsEditor,
    },
  });
  const multiSelectActionButtonElement =
    innerViewState.multiSelectActionButtonElement;
  const setMultiSelectActionButtonElement =
    innerViewLogic.setMultiSelectActionButtonElement;
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dashboardTopBarInputRef = useRef<HTMLInputElement>(null);
  const searchComposerEditorRef = useRef<MemexEditorRef>(null);
  const externalUnifiedComposerMountRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const mobilePullRefreshIndicatorRef = useRef<HTMLDivElement>(null);
  const isDragSelectionActive = state.dragSelection != null;
  const navigationScrollRequest = innerViewState.navigationScrollRequest;
  const setNavigationScrollRequest = innerViewLogic.setNavigationScrollRequest;
  const dashboardSearchComposerOverlayHeight =
    innerViewState.dashboardSearchComposerOverlayHeight;
  const setDashboardSearchComposerOverlayHeight = (
    update: number | ((current: number) => number),
  ): void =>
    innerViewLogic.setDashboardSearchComposerOverlayHeight(
      typeof update === "function"
        ? update(innerViewLogic.state.dashboardSearchComposerOverlayHeight)
        : update,
    );
  const isGridColumnDropdownOpen = innerViewState.isGridColumnDropdownOpen;
  const isSearchModeDropdownOpen = innerViewState.isSearchModeDropdownOpen;
  const gridColumnDropdownTarget = useDomHost(
    innerViewLogic.gridColumnAnchor,
    isGridColumnDropdownOpen,
  );
  const sortDropdownTarget = useDomHost(
    innerViewLogic.sortAnchor,
    innerViewState.isSortDropdownOpen,
  );
  const searchModeDropdownTarget = useDomHost(
    innerViewLogic.searchModeAnchor,
    isSearchModeDropdownOpen,
  );
  const { attach: setGridColumnDropdownTarget } =
    innerViewLogic.gridColumnAnchor;
  const { attach: setSortDropdownTarget } = innerViewLogic.sortAnchor;
  const { attach: setSearchModeDropdownTarget } =
    innerViewLogic.searchModeAnchor;
  const setIsSearchModeDropdownOpen =
    innerViewLogic.setIsSearchModeDropdownOpen;
  const searchModeDropdownSurfaceRef = useRef<HTMLElement | null>(null);
  // Destructured so the compiler does not type `logic` as a ref.
  const failedUrlInboxPopoverTarget = useDomHost(
    logic.failedUrlInboxAnchor,
    state.isFailedUrlInboxPopoverOpen,
  );
  const { attach: setFailedUrlInboxPopoverTarget } = logic.failedUrlInboxAnchor;
  return {
    logic,
    containerRef,
    innerViewLogic,
    scrollContainerRef,
    state,
    innerViewState,
    externalUnifiedComposerMountRef,
    benchmark,
    shouldHideSearchChrome,
    dashboardTopBarInputRef,
    searchComposerEditorRef,
    inputRef,
    selectionController,
    loadMoreSentinelRef,
    isDragSelectionActive,
    setNavigationScrollRequest,
    mobilePullRefreshIndicatorRef,
    contentEntities,
    searchLogicProps,
    resultsGlobalState,
    resultsPaneInputsLogic,
    shouldUseCustomInPageDateTimePicker,
    effectiveAvailableViews,
    filterSelectionLogic,
    isGridColumnDropdownOpen,
    searchModeDropdownSurfaceRef,
    saveContentBulkImportProgress,
    searchModeDropdownTarget,
    isSearchModeDropdownOpen,
    setSearchModeDropdownTarget,
    setIsSearchModeDropdownOpen,
    externalAgentLaunchProvider,
    failedUrlInboxPopoverTarget,
    sortDropdownTarget,
    gridColumnDropdownTarget,
    setMultiSelectActionButtonElement,
    setFailedUrlInboxPopoverTarget,
    setSortDropdownTarget,
    setGridColumnDropdownTarget,
    dashboardSearchComposerOverlayHeight,
    multiSelectActionButtonElement,
    savingContentEntityIds,
    aiSearchSetup,
    resultsQuery,
    navigationScrollRequest,
    aiSearchSetupState,
    aiSearchSetupWarning,
  };
};
