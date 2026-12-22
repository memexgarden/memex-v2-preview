import { ConfirmationDialogLogic } from "@/features/core/ui/components/confirmation-dialog";
import { SearchFilterFoldingLogic } from "./filter-folding-logic";
import { Logic } from "@app/common/features/core/logic/logic";
import { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";
import { DEFAULT_SEARCH_RELEVANCE_THRESHOLD } from "@/features/search/utils/stream-search-request";
export type { SearchResultEntity } from "../../types";
// web.tsx and grid-card-height-model.ts are over the size limit and keep this import path.
export type { SearchSnippet } from "./search-logic-types";
export {
  SEARCH_RESULTS_GRID_BREAKPOINT_OFFSET_PX,
  SEARCH_RESULTS_GRID_GAP_PX,
  SEARCH_RESULTS_GRID_HORIZONTAL_PADDING_PX,
  SEARCH_RESULTS_GRID_MAX_CARD_WIDTH_PX,
  SEARCH_RESULTS_GRID_MAX_COLUMNS,
  SEARCH_RESULTS_GRID_MIN_CARD_WIDTH_PX,
  SEARCH_RESULTS_GRID_MIN_COLUMNS,
  calculateSearchResultsGridLayout,
  clampSearchResultsGridColumnCount,
  type SearchResultsGridLayout,
} from "./grid-layout";
import { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY } from "../../storage";
import { SearchPerformanceTracker } from "./search-performance-tracker";
import {
  isPersistedDashboardContentScope,
  DEFAULT_COLLAPSED_FILTER_SECTIONS,
  DEFAULT_COLLAPSED_FILTER_GROUPS,
} from "./filter-sidebar-model";
import type {
  SearchLogicEvents,
  SearchLogicState,
  SearchLogicProps,
} from "./search-logic-types";
import {
  createInitialSearchState,
  getInitialDashboardSearchState,
} from "../../utils/search-initial-state";
import type {
  SearchLogicCore,
  SearchLogicDeps,
  SearchLogicPlugins,
} from "./search-logic-core";
import { createSearchSourceParams } from "./search-source-params";
import { createSearchResultMerges } from "./search-result-merges";
import { createSearchShareLinks } from "./search-share-links";
import { createSearchEventStreams } from "./search-event-streams";
import { createSearchLogicRuntime } from "./search-logic-runtime";
import { createSearchDashboardPersistence } from "./search-dashboard-persistence";
import { createSearchContainerWidth } from "./search-container-width";
import { createSearchViewSettings } from "./search-view-settings";
import { createSearchRelatedContent } from "./search-related-content";
import { createSearchResultProcessing } from "./search-result-processing";
import { createSearchScopedContentSet } from "./search-scoped-content-set";
import { createSearchFailedUrlInbox } from "./search-failed-url-inbox";
import { createSearchMobileShare } from "./search-mobile-share";
import { createSearchExternalAgent } from "./search-external-agent";
import { createSearchResultSelection } from "./search-result-selection";
import { createSearchResultClipboard } from "./search-result-clipboard";
import { createSearchResultMutations } from "./search-result-mutations";
import { createSearchResultList } from "./search-result-list";
import { createSearchResultNavigation } from "./search-result-navigation";
import { createSearchResultKeyboard } from "./search-result-keyboard";
import { createSearchFilterOptions } from "./search-filter-options";
import { createSearchPostInitialLoads } from "./search-post-initial-loads";
import { createSearchTopBar } from "./search-top-bar";
import { createSearchLoadTriggers } from "./search-load-triggers";
import { createSearchFilterUpdates } from "./search-filter-updates";
import { createSearchFilterActions } from "./search-filter-actions";
import { createSearchDashboardViews } from "./search-dashboard-views";
import { createSearchQuerySubmission } from "./search-query-submission";
import { createSearchStreamedSearch } from "./search-streamed-search";
import { createSearchContentLoading } from "./search-content-loading";
import { createSearchInitialUiState } from "./search-initial-ui-state";
import { createSearchInputSync } from "./search-input-sync";
import { createSearchLogicInitialization } from "./search-logic-initialization";
// Tests import these from this module.
export { SearchAnnotationResultLogic } from "./annotation-result-logic";
export { buildSearchFilterScopeExpression } from "./filter-scope-expression";
export {
  DEFAULT_COLLAPSED_FILTER_GROUPS,
  DEFAULT_COLLAPSED_FILTER_SECTIONS,
} from "./filter-sidebar-model";
export type { FilterSectionKey } from "./filter-sidebar-model";
export { DEFAULT_SEARCH_RELEVANCE_THRESHOLD };
export { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY };

export class SearchLogic extends Logic<
  SearchLogicDeps,
  SearchLogicState,
  SearchLogicEvents,
  SearchLogicPlugins
> {
  /** Search performance telemetry: no state, no await on the search path. */
  private readonly searchPerformance = new SearchPerformanceTracker({
    ...this.deps.services.searchPerformanceConfig,
    getState: () => this.state,
    getInputs: () => this.currentInputs,
    getSignal: () => this.signal,
    subscribe: (listener) => this.subscribe(listener),
    send: (event) => {
      void this.deps.bgModules.searchPerformance
        .recordSearchPerformanceEvent(event)
        .catch((error: unknown) => {
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "search-performance:record-failed",
              errorClass: "yellow",
            },
          });
        });
    },
  });
  private readonly runtime = createSearchLogicRuntime(this.signal);
  private readonly core: SearchLogicCore = {
    deps: this.deps,
    events: this.events,
    plugins: this.plugins,
    searchPerformance: this.searchPerformance,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getSignal: () => this.signal,
    getInputs: () => this.currentInputs,
    executeTask: (name, task) => this.executeTask(name, task),
    listen: (emitter, listener) => this.listen(emitter, listener),
    registerCleanup: (cleanup) => this.registerCleanup(cleanup),
    subscribe: (listener) => this.subscribe(listener),
  };
  private readonly source = createSearchSourceParams({
    ...this.core,
  });
  private readonly merges = createSearchResultMerges({
    ...this.core,
  });
  private readonly share = createSearchShareLinks({
    ...this.core,
  });
  private readonly streams = createSearchEventStreams({
    ...this.core,
    runtime: this.runtime,
    source: () => this.source,
  });
  private readonly persist = createSearchDashboardPersistence({
    ...this.core,
    source: () => this.source,
  });
  private readonly container = createSearchContainerWidth({
    ...this.core,
    runtime: this.runtime,
    setViewMode: (...args) => this.setViewMode(...args),
  });
  private readonly view = createSearchViewSettings({
    ...this.core,
    runtime: this.runtime,
    handleSelectSummary: (...args) => this.handleSelectSummary(...args),
    handleSelect: (...args) => this.handleSelect(...args),
    applySearchFilterUpdates: (...args) =>
      this.filterUpdates.applySearchFilterUpdates(...args),
    persist: () => this.persist,
  });
  private readonly related = createSearchRelatedContent({
    ...this.core,
    runtime: this.runtime,
    hydrateMissingTagEntities: (...args) =>
      this.results.hydrateMissingTagEntities(...args),
    streams: () => this.streams,
  });
  private readonly results = createSearchResultProcessing({
    ...this.core,
    runtime: this.runtime,
    related: () => this.related,
  });
  private readonly scoped = createSearchScopedContentSet({
    ...this.core,
    runtime: this.runtime,
    results: () => this.results,
    loadContent: (...args) => this.loadContent(...args),
  });
  private readonly inbox = createSearchFailedUrlInbox({
    ...this.core,
    merges: () => this.merges,
    recordUrlIngestionSuccess: (...args) =>
      this.recordUrlIngestionSuccess(...args),
  });
  private readonly mobileShare = createSearchMobileShare({
    ...this.core,
    inbox: () => this.inbox,
  });
  private readonly agent = createSearchExternalAgent({
    ...this.core,
    runtime: this.runtime,
    source: () => this.source,
    getSelectionState: (...args) => this.selection.getSelectionState(...args),
  });
  private readonly selection = createSearchResultSelection({
    ...this.core,
    runtime: this.runtime,
    getNavigableResults: (...args) => this.nav.getNavigableResults(...args),
    removeEntitiesFromLocalCache: (...args) =>
      this.mutations.removeEntitiesFromLocalCache(...args),
    deleteEntity: (...args) => this.deleteEntity(...args),
    addTag: (...args) => this.addTag(...args),
  });
  private readonly clipboard = createSearchResultClipboard({
    ...this.core,
    selection: () => this.selection,
    getEntityUrl: (...args) => this.getEntityUrl(...args),
  });
  private readonly mutations = createSearchResultMutations({
    ...this.core,
    selection: () => this.selection,
    merges: () => this.merges,
    getOpenSearchResultContext: (...args) =>
      this.keyboard.getOpenSearchResultContext(...args),
    agent: () => this.agent,
    addTagFilterAndOpenSidebar: (...args) =>
      this.addTagFilterAndOpenSidebar(...args),
    inbox: () => this.inbox,
    view: () => this.view,
    submitNamedEntityFeedback: (...args) =>
      this.submitNamedEntityFeedback(...args),
  });
  private readonly resultList = createSearchResultList({
    ...this.core,
    runtime: this.runtime,
    selection: () => this.selection,
  });
  private readonly nav = createSearchResultNavigation({
    ...this.core,
    resultList: () => this.resultList,
    selection: () => this.selection,
    loadMore: (...args) => this.loadMore(...args),
  });
  private readonly keyboard = createSearchResultKeyboard({
    ...this.core,
    runtime: this.runtime,
    mutations: () => this.mutations,
    nav: () => this.nav,
    submitQuery: (...args) => this.submitQuery(...args),
    submitCurrentQuery: (...args) => this.query.submitCurrentQuery(...args),
    submitDraftQuery: (...args) => this.submitDraftQuery(...args),
  });
  private readonly filterOptions = createSearchFilterOptions({
    ...this.core,
    runtime: this.runtime,
    applySearchFilterUpdates: (...args) =>
      this.filterUpdates.applySearchFilterUpdates(...args),
  });
  private readonly postInitial = createSearchPostInitialLoads({
    ...this.core,
    runtime: this.runtime,
    filterOptions: () => this.filterOptions,
    inbox: () => this.inbox,
    loadDashboardViews: (...args) => this.views.loadDashboardViews(...args),
  });
  private readonly topBar = createSearchTopBar({
    ...this.core,
    runtime: this.runtime,
    keyboard: () => this.keyboard,
    setQuery: (...args) => this.setQuery(...args),
    persist: () => this.persist,
    runLatestFilterSidebarSearchAfterUiPaint: (...args) =>
      this.filterUpdates.runLatestFilterSidebarSearchAfterUiPaint(...args),
    loadContent: (...args) => this.loadContent(...args),
    postInitial: () => this.postInitial,
  });
  private readonly loadTriggers = createSearchLoadTriggers({
    ...this.core,
    runtime: this.runtime,
    loadMore: (...args) => this.loadMore(...args),
    loadContent: (...args) => this.loadContent(...args),
    syncStateToCurrentSharedScope: (...args) =>
      this.views.syncStateToCurrentSharedScope(...args),
    getPendingDashboardViewDeepLinkId: (...args) =>
      this.views.getPendingDashboardViewDeepLinkId(...args),
    resolveInitialDashboardView: (...args) =>
      this.views.resolveInitialDashboardView(...args),
    postInitial: () => this.postInitial,
  });
  private readonly filterUpdates = createSearchFilterUpdates({
    ...this.core,
    runtime: this.runtime,
    loadContent: (...args) => this.loadContent(...args),
    selection: () => this.selection,
    persist: () => this.persist,
    topBar: () => this.topBar,
    filterOptions: () => this.filterOptions,
  });
  private readonly filterActions = createSearchFilterActions({
    ...this.core,
    runtime: this.runtime,
    filterUpdates: () => this.filterUpdates,
    postInitial: () => this.postInitial,
    persist: () => this.persist,
  });
  private readonly views = createSearchDashboardViews({
    ...this.core,
    runtime: this.runtime,
    source: () => this.source,
    loadContent: (...args) => this.loadContent(...args),
    selection: () => this.selection,
    applyDashboardSearchCacheOverrides: (...args) =>
      this.initialLoad.applyDashboardSearchCacheOverrides(...args),
    filterUpdates: () => this.filterUpdates,
  });
  private readonly query = createSearchQuerySubmission({
    ...this.core,
    runtime: this.runtime,
    source: () => this.source,
    loadContent: (...args) => this.loadContent(...args),
    selection: () => this.selection,
    mobileShare: () => this.mobileShare,
    persist: () => this.persist,
    nav: () => this.nav,
    keyboard: () => this.keyboard,
    filterUpdates: () => this.filterUpdates,
    streams: () => this.streams,
    topBar: () => this.topBar,
    startStreamedSearch: (...args) =>
      this.streamed.startStreamedSearch(...args),
  });
  private readonly streamed = createSearchStreamedSearch({
    ...this.core,
    runtime: this.runtime,
    agent: () => this.agent,
    persist: () => this.persist,
    streams: () => this.streams,
    results: () => this.results,
    mutations: () => this.mutations,
    related: () => this.related,
    postInitial: () => this.postInitial,
  });
  private readonly load = createSearchContentLoading({
    ...this.core,
    runtime: this.runtime,
    streams: () => this.streams,
    topBar: () => this.topBar,
    source: () => this.source,
    scoped: () => this.scoped,
    postInitial: () => this.postInitial,
    streamed: () => this.streamed,
    applyEntityEvent: (...args) => this.initialLoad.applyEntityEvent(...args),
  });
  private readonly initialLoad = createSearchInitialUiState({
    ...this.core,
    runtime: this.runtime,
    filterUpdates: () => this.filterUpdates,
    persist: () => this.persist,
    merges: () => this.merges,
    mutations: () => this.mutations,
    container: () => this.container,
    streams: () => this.streams,
  });
  private readonly inputs = createSearchInputSync({
    ...this.core,
    runtime: this.runtime,
    loadTriggers: () => this.loadTriggers,
    filterOptions: () => this.filterOptions,
    views: () => this.views,
    query: () => this.query,
    mobileShare: () => this.mobileShare,
    container: () => this.container,
    postInitial: () => this.postInitial,
    load: () => this.load,
    scoped: () => this.scoped,
    filterActions: () => this.filterActions,
    view: () => this.view,
  });
  private readonly lifecycle = createSearchLogicInitialization({
    ...this.core,
    runtime: this.runtime,
    inputs: () => this.inputs,
    container: () => this.container,
    views: () => this.views,
    initialLoad: () => this.initialLoad,
    inbox: () => this.inbox,
    source: () => this.source,
    load: () => this.load,
    postInitial: () => this.postInitial,
    keyboard: () => this.keyboard,
    merges: () => this.merges,
    filterUpdates: () => this.filterUpdates,
  });
  getContainerElementRef(
    ref: { current: HTMLDivElement | null },
    isSurfaceActive: boolean | undefined,
  ) {
    return this.container.getContainerElementRef(ref, isSurfaceActive);
  }

  constructor(deps: SearchLogicDeps) {
    super({
      deps,
      initialState: createInitialSearchState({
        ...deps,
        ...deps.initialInputs,
      }),
      plugins: {
        confirmation: () => new ConfirmationDialogLogic({}),
        // Start with My Library, Filters, and Search Terms open.
        // The other sections start collapsed.
        filterFolding: () =>
          new SearchFilterFoldingLogic({
            initialCollapsedGroups: DEFAULT_COLLAPSED_FILTER_GROUPS,
            initialCollapsedSections: DEFAULT_COLLAPSED_FILTER_SECTIONS,
          }),
      },
    });
    const initialScope = this.state.selectedContentScope;
    this.runtime.lastNonPageContentScope = isPersistedDashboardContentScope(
      initialScope,
    )
      ? initialScope
      : (getInitialDashboardSearchState({
          ...deps,
          ...deps.initialInputs,
        })?.contentScope ?? "library");
  }
  removePendingMobileSharePayload =
    this.mobileShare.removePendingMobileSharePayload;
  reportResultCardsPreloadFailure =
    this.persist.reportResultCardsPreloadFailure;
  protected onInputsChange(previous: Readonly<SearchLogicProps>): void {
    return this.inputs.onInputsChange(previous);
  }
  consumeMobileSharedUrls = this.mobileShare.consumeMobileSharedUrls;
  tryTriggerLoadMore = this.loadTriggers.tryTriggerLoadMore;
  clearPendingLoadMoreRequest = this.loadTriggers.clearPendingLoadMoreRequest;
  refreshContentFromPullGesture =
    this.loadTriggers.refreshContentFromPullGesture;
  syncAvailableViews = this.views.syncAvailableViews;
  loadMoreDomainFilters = this.filterOptions.loadMoreDomainFilters;
  setDomainFilterQuery = this.filterOptions.setDomainFilterQuery;
  toggleDomainFilter = this.filterOptions.toggleDomainFilter;
  protected onInitialize(): Promise<void> {
    return this.lifecycle.onInitialize();
  }
  toggleSelectionView() {
    return this.selection.toggleSelectionView();
  }
  showSelectionView() {
    return this.selection.showSelectionView();
  }
  toggleSelection = this.selection.toggleSelection;
  selectRange = this.selection.selectRange;
  clearSelection() {
    return this.selection.clearSelection();
  }
  confirmClearSelection = this.selection.confirmClearSelection;
  copySelectedUrls() {
    return this.clipboard.copySelectedUrls();
  }
  copySelectedResults() {
    return this.clipboard.copySelectedResults();
  }
  deleteSelectedEntities() {
    return this.selection.deleteSelectedEntities();
  }
  addTagsToSelectedEntities(tagId: string, tagName: string) {
    return this.selection.addTagsToSelectedEntities(tagId, tagName);
  }
  shouldAskInCurrentChat = this.agent.shouldAskInCurrentChat;
  openConfiguredExternalAgentChat = this.agent.openConfiguredExternalAgentChat;
  selectComposerAskMode = this.agent.selectComposerAskMode;
  closeExternalAgentConnectionGate =
    this.agent.closeExternalAgentConnectionGate;
  resumeExternalAgentRequest = this.agent.resumeExternalAgentRequest;
  addSelectedToAi() {
    return this.agent.addSelectedToAi();
  }
  addSearchResultToAi = this.agent.addSearchResultToAi;
  setDragSelection(selection?: {
    start: { x: number; y: number };
    current: { x: number; y: number };
    mode: "append" | "replace" | "remove";
    initialSelectedIds: string[];
  }) {
    return this.selection.setDragSelection(selection);
  }
  dismissPendingSearchEntry = this.merges.dismissPendingSearchEntry;
  setMultiSelectActionMenuOpen = this.selection.setMultiSelectActionMenuOpen;
  setMultiSelectTagPickerOpen = this.selection.setMultiSelectTagPickerOpen;
  setDraftQuery = this.topBar.setDraftQuery;
  setDashboardMobileSearchState = this.topBar.setDashboardMobileSearchState;
  openDashboardMobileSearch = this.topBar.openDashboardMobileSearch;
  collapseDashboardMobileSearch = this.topBar.collapseDashboardMobileSearch;
  handleTopBarSearchInputKeyDown = this.topBar.handleTopBarSearchInputKeyDown;
  handleDashboardMobileSearchFrameBlur =
    this.topBar.handleDashboardMobileSearchFrameBlur;
  closeOrCollapseDashboardMobileSearch =
    this.topBar.closeOrCollapseDashboardMobileSearch;
  setSearchMode = this.topBar.setSearchMode;
  toggleCollapsedFilterSection = this.topBar.toggleCollapsedFilterSection;
  toggleCollapsedFilterSections = this.topBar.toggleCollapsedFilterSections;
  toggleCollapsedFilterGroup = this.topBar.toggleCollapsedFilterGroup;
  openShareModal = this.share.openShareModal;
  closeShareModal = this.share.closeShareModal;
  setShareTitle = this.share.setShareTitle;
  setShareDescription = this.share.setShareDescription;
  buildPublicSharedSearchUrl = this.share.buildPublicSharedSearchUrl;
  buildPublicSharedSearchUrlForLink =
    this.share.buildPublicSharedSearchUrlForLink;
  openDashboard = this.share.openDashboard;
  openVisitedSharedLink = this.share.openVisitedSharedLink;
  openPromoLearnMore = this.share.openPromoLearnMore;
  dismissTwitterClaimDashboardNotice =
    this.share.dismissTwitterClaimDashboardNotice;
  loadSharedSearchLinks = this.share.loadSharedSearchLinks;
  createSharedSearchLink = this.share.createSharedSearchLink;
  copySharedSearchLink = this.share.copySharedSearchLink;
  copyExistingSharedSearchLink = this.share.copyExistingSharedSearchLink;
  deleteExistingSharedSearchLink = this.share.deleteExistingSharedSearchLink;
  updateExistingSharedSearchLink = this.share.updateExistingSharedSearchLink;
  loadVisitedSharedSearchLinks = this.share.loadVisitedSharedSearchLinks;
  startEditingVisitedSharedLinkAlias =
    this.share.startEditingVisitedSharedLinkAlias;
  cancelEditingVisitedSharedLinkAlias =
    this.share.cancelEditingVisitedSharedLinkAlias;
  setVisitedLinkAliasDraft = this.share.setVisitedLinkAliasDraft;
  saveVisitedSharedLinkAlias = this.share.saveVisitedSharedLinkAlias;
  deleteVisitedSharedSearchLink = this.share.deleteVisitedSharedSearchLink;
  claimTwitterAccount = this.share.claimTwitterAccount;
  setSelectedReferenceMode = this.view.setSelectedReferenceMode;
  toggleResultPreviewMode = this.view.toggleResultPreviewMode;
  selectResultEntity = this.view.selectResultEntity;
  setContainerWidth = this.container.setContainerWidth;
  setObservedContainerElement = this.container.setObservedContainerElement;
  protected onCleanup(): Promise<void> {
    return this.initialLoad.onCleanup();
  }
  recordUrlIngestionFailure(params: {
    url: string;
    normalized_url?: string;
    content_type: FailedUrlInboxEntry["content_type"];
    source: FailedUrlInboxEntry["source"];
    failure_code?: string;
    failure_message: string;
  }) {
    return this.mobileShare.recordUrlIngestionFailure(params);
  }
  recordUrlIngestionSuccess(params: { normalizedUrl: string }): Promise<void> {
    return this.mobileShare.recordUrlIngestionSuccess(params);
  }
  importSharedUrls(urls: string[], tagIds?: string[]): Promise<void> {
    return this.mobileShare.importSharedUrls(urls, tagIds);
  }
  retryFailedUrlInboxEntry = this.inbox.retryFailedUrlInboxEntry;
  readonly failedUrlInboxAnchor = this.inbox.failedUrlInboxAnchor;
  setIsFailedUrlInboxPopoverOpen = this.inbox.setIsFailedUrlInboxPopoverOpen;
  removeFailedUrlInboxEntry = this.inbox.removeFailedUrlInboxEntry;
  importSharedUrl(
    url: string,
    tagIds?: string[],
    expectedUserId?: string,
  ): Promise<void> {
    return this.mobileShare.importSharedUrl(url, tagIds, expectedUserId);
  }
  updateDragSelection(
    current: { x: number; y: number },
    selectedIdsUnderLasso: string[],
  ) {
    return this.selection.updateDragSelection(current, selectedIdsUnderLasso);
  }
  cancelDragSelection() {
    return this.selection.cancelDragSelection();
  }
  finishDragSelection(
    selectedIds: string[],
    options?: { mode: "append" | "replace" | "remove" },
  ) {
    return this.selection.finishDragSelection(selectedIds, options);
  }
  patchScopedContentEntitySetFromCache =
    this.scoped.patchScopedContentEntitySetFromCache;
  loadContent = this.load.loadContent;
  loadMore = this.load.loadMore;
  hasImportableQueryUrls(query?: string): boolean {
    return this.query.hasImportableQueryUrls(query);
  }
  submitQuery = this.query.submitQuery;
  submitDraftQuery = this.query.submitDraftQuery;
  setQuery = this.query.setQuery;
  setSearchDefinition = this.query.setSearchDefinition;
  selectDashboardView = this.views.selectDashboardView;
  selectDashboardContentScope = this.views.selectDashboardContentScope;
  setStartDate = this.filterUpdates.setStartDate;
  setEndDate = this.filterUpdates.setEndDate;
  setRelativeTimeRange = this.filterUpdates.setRelativeTimeRange;
  resetSearchFilters = this.filterUpdates.resetSearchFilters;
  clearFilterSelections = this.filterActions.clearFilterSelections;
  clearFilterSectionSelections =
    this.filterActions.clearFilterSectionSelections;
  clearFilterSection = this.filterActions.clearFilterSection;
  toggleContentType = this.filterActions.toggleContentType;
  toggleTagId = this.filterActions.toggleTagId;
  toggleXPostSaveTypeTag = this.filterActions.toggleXPostSaveTypeTag;
  setNamedEntityFilterQuery = this.filterOptions.setNamedEntityFilterQuery;
  toggleNamedEntityId = this.filterOptions.toggleNamedEntityId;
  loadMoreNamedEntityFilters = this.filterOptions.loadMoreNamedEntityFilters;
  submitNamedEntityFeedback = this.filterOptions.submitNamedEntityFeedback;
  cycleTagFilterMode = this.filterActions.cycleTagFilterMode;
  addTagFilterAndOpenSidebar = this.filterActions.addTagFilterAndOpenSidebar;
  toggleFilters = this.filterActions.toggleFilters;
  openFilters = this.filterActions.openFilters;
  setDashboardFilterSidebarMode =
    this.filterActions.setDashboardFilterSidebarMode;
  toggleDashboardFilterSidebarMode =
    this.filterActions.toggleDashboardFilterSidebarMode;
  setSortBy = this.view.setSortBy;
  setViewMode = this.view.setViewMode;
  setGridMaxColumnCount = this.view.setGridMaxColumnCount;
  setViewWidth = this.container.setViewWidth;
  showNotes = this.view.showNotes;
  hideNotes = this.view.hideNotes;
  setRelevanceThreshold = this.query.setRelevanceThreshold;
  confirmRelevanceThreshold = this.query.confirmRelevanceThreshold;
  runHybridSearch = this.query.runHybridSearch;
  deleteEntity = this.mutations.deleteEntity;
  addTag = this.mutations.addTag;
  addTags = this.mutations.addTags;
  saveAnnotationToLibrary = this.mutations.saveAnnotationToLibrary;
  saveUnsavedResult = this.mutations.saveUnsavedResult;
  removeTag = this.mutations.removeTag;
  setNotePrivate = this.mutations.setNotePrivate;
  openResult = this.mutations.openResult;
  annotateResult = this.mutations.annotateResult;
  readonly resultCardActions = this.mutations.resultCardActions;
  readonly resultCardActionsWithOpenNotes =
    this.mutations.resultCardActionsWithOpenNotes;
  addContentEntitiesToCache = this.mutations.addContentEntitiesToCache;
  openVideoMiniPlayer = this.mutations.openVideoMiniPlayer;
  emitResultCardEvent = this.mutations.emitResultCardEvent;
  getAllResults = this.resultList.getAllResults;
  reportCommittedSearchResults = this.resultList.reportCommittedSearchResults;
  setVisibleResultIds = this.resultList.setVisibleResultIds;
  setGridNavigationItems = this.resultList.setGridNavigationItems;
  focusResultIndex = this.nav.focusResultIndex;
  clearFocusedResultSelection = this.nav.clearFocusedResultSelection;
  getSelectedNavigableResultId = this.nav.getSelectedNavigableResultId;
  navigateDown = this.nav.navigateDown;
  navigateUp = this.nav.navigateUp;
  navigateLeft = this.nav.navigateLeft;
  navigateRight = this.nav.navigateRight;
  getEntityUrl = this.keyboard.getEntityUrl;
  getResultLinkUrl = this.keyboard.getResultLinkUrl;
  handleSelect = this.keyboard.handleSelect;
  handleSelectSummary = this.keyboard.handleSelectSummary;
  handleYoutubeSegmentSelect = this.keyboard.handleYoutubeSegmentSelect;
  handleKeyboardEvent = this.keyboard.handleKeyboardEvent;
  handleComposerInputKeyboardEvent =
    this.keyboard.handleComposerInputKeyboardEvent;
}
