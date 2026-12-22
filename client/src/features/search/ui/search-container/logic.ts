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
import { createSearchLogicRuntime } from "./search-logic-runtime";
import { createSearchLogicParts } from "./search-logic-parts";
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
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failure is reported also when the page has closed.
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
  private readonly parts = createSearchLogicParts({
    core: this.core,
    runtime: this.runtime,
  });
  getContainerElementRef(
    ref: { current: HTMLDivElement | null },
    isSurfaceActive: boolean | undefined,
  ) {
    return this.parts.container.getContainerElementRef(ref, isSurfaceActive);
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
    this.parts.mobileShare.removePendingMobileSharePayload;
  reportResultCardsPreloadFailure =
    this.parts.persist.reportResultCardsPreloadFailure;
  protected onInputsChange(previous: Readonly<SearchLogicProps>): void {
    return this.parts.inputs.onInputsChange(previous);
  }
  consumeMobileSharedUrls = this.parts.mobileShare.consumeMobileSharedUrls;
  tryTriggerLoadMore = this.parts.loadTriggers.tryTriggerLoadMore;
  clearPendingLoadMoreRequest =
    this.parts.loadTriggers.clearPendingLoadMoreRequest;
  refreshContentFromPullGesture =
    this.parts.loadTriggers.refreshContentFromPullGesture;
  syncAvailableViews = this.parts.views.syncAvailableViews;
  loadMoreDomainFilters = this.parts.filterOptions.loadMoreDomainFilters;
  setDomainFilterQuery = this.parts.filterOptions.setDomainFilterQuery;
  toggleDomainFilter = this.parts.filterOptions.toggleDomainFilter;
  protected onInitialize(): Promise<void> {
    return this.parts.lifecycle.onInitialize();
  }
  toggleSelectionView() {
    return this.parts.selection.toggleSelectionView();
  }
  showSelectionView() {
    return this.parts.selection.showSelectionView();
  }
  toggleSelection = this.parts.selection.toggleSelection;
  selectRange = this.parts.selection.selectRange;
  clearSelection() {
    return this.parts.selection.clearSelection();
  }
  confirmClearSelection = this.parts.selection.confirmClearSelection;
  copySelectedUrls() {
    return this.parts.clipboard.copySelectedUrls();
  }
  copySelectedResults() {
    return this.parts.clipboard.copySelectedResults();
  }
  deleteSelectedEntities() {
    return this.parts.selection.deleteSelectedEntities();
  }
  addTagsToSelectedEntities(tagId: string, tagName: string) {
    return this.parts.selection.addTagsToSelectedEntities(tagId, tagName);
  }
  shouldAskInCurrentChat = this.parts.agent.shouldAskInCurrentChat;
  openConfiguredExternalAgentChat =
    this.parts.agent.openConfiguredExternalAgentChat;
  selectComposerAskMode = this.parts.agent.selectComposerAskMode;
  closeExternalAgentConnectionGate =
    this.parts.agent.closeExternalAgentConnectionGate;
  resumeExternalAgentRequest = this.parts.agent.resumeExternalAgentRequest;
  addSelectedToAi() {
    return this.parts.agent.addSelectedToAi();
  }
  addSearchResultToAi = this.parts.agent.addSearchResultToAi;
  setDragSelection(selection?: {
    start: { x: number; y: number };
    current: { x: number; y: number };
    mode: "append" | "replace" | "remove";
    initialSelectedIds: string[];
  }) {
    return this.parts.selection.setDragSelection(selection);
  }
  dismissPendingSearchEntry = this.parts.merges.dismissPendingSearchEntry;
  setMultiSelectActionMenuOpen =
    this.parts.selection.setMultiSelectActionMenuOpen;
  setMultiSelectTagPickerOpen =
    this.parts.selection.setMultiSelectTagPickerOpen;
  setDraftQuery = this.parts.topBar.setDraftQuery;
  setDashboardMobileSearchState =
    this.parts.topBar.setDashboardMobileSearchState;
  openDashboardMobileSearch = this.parts.topBar.openDashboardMobileSearch;
  collapseDashboardMobileSearch =
    this.parts.topBar.collapseDashboardMobileSearch;
  handleTopBarSearchInputKeyDown =
    this.parts.topBar.handleTopBarSearchInputKeyDown;
  handleDashboardMobileSearchFrameBlur =
    this.parts.topBar.handleDashboardMobileSearchFrameBlur;
  closeOrCollapseDashboardMobileSearch =
    this.parts.topBar.closeOrCollapseDashboardMobileSearch;
  setSearchMode = this.parts.topBar.setSearchMode;
  toggleCollapsedFilterSection = this.parts.topBar.toggleCollapsedFilterSection;
  toggleCollapsedFilterSections =
    this.parts.topBar.toggleCollapsedFilterSections;
  toggleCollapsedFilterGroup = this.parts.topBar.toggleCollapsedFilterGroup;
  openShareModal = this.parts.share.openShareModal;
  closeShareModal = this.parts.share.closeShareModal;
  setShareTitle = this.parts.share.setShareTitle;
  setShareDescription = this.parts.share.setShareDescription;
  buildPublicSharedSearchUrl = this.parts.share.buildPublicSharedSearchUrl;
  buildPublicSharedSearchUrlForLink =
    this.parts.share.buildPublicSharedSearchUrlForLink;
  openDashboard = this.parts.share.openDashboard;
  openVisitedSharedLink = this.parts.share.openVisitedSharedLink;
  openPromoLearnMore = this.parts.share.openPromoLearnMore;
  dismissTwitterClaimDashboardNotice =
    this.parts.share.dismissTwitterClaimDashboardNotice;
  loadSharedSearchLinks = this.parts.share.loadSharedSearchLinks;
  createSharedSearchLink = this.parts.share.createSharedSearchLink;
  copySharedSearchLink = this.parts.share.copySharedSearchLink;
  copyExistingSharedSearchLink = this.parts.share.copyExistingSharedSearchLink;
  deleteExistingSharedSearchLink =
    this.parts.share.deleteExistingSharedSearchLink;
  updateExistingSharedSearchLink =
    this.parts.share.updateExistingSharedSearchLink;
  loadVisitedSharedSearchLinks = this.parts.share.loadVisitedSharedSearchLinks;
  startEditingVisitedSharedLinkAlias =
    this.parts.share.startEditingVisitedSharedLinkAlias;
  cancelEditingVisitedSharedLinkAlias =
    this.parts.share.cancelEditingVisitedSharedLinkAlias;
  setVisitedLinkAliasDraft = this.parts.share.setVisitedLinkAliasDraft;
  saveVisitedSharedLinkAlias = this.parts.share.saveVisitedSharedLinkAlias;
  deleteVisitedSharedSearchLink =
    this.parts.share.deleteVisitedSharedSearchLink;
  claimTwitterAccount = this.parts.share.claimTwitterAccount;
  setSelectedReferenceMode = this.parts.view.setSelectedReferenceMode;
  toggleResultPreviewMode = this.parts.view.toggleResultPreviewMode;
  selectResultEntity = this.parts.view.selectResultEntity;
  setContainerWidth = this.parts.container.setContainerWidth;
  setObservedContainerElement =
    this.parts.container.setObservedContainerElement;
  protected onCleanup(): Promise<void> {
    return this.parts.initialLoad.onCleanup();
  }
  recordUrlIngestionFailure(params: {
    url: string;
    normalized_url?: string;
    content_type: FailedUrlInboxEntry["content_type"];
    source: FailedUrlInboxEntry["source"];
    failure_code?: string;
    failure_message: string;
  }) {
    return this.parts.mobileShare.recordUrlIngestionFailure(params);
  }
  recordUrlIngestionSuccess(params: { normalizedUrl: string }): Promise<void> {
    return this.parts.mobileShare.recordUrlIngestionSuccess(params);
  }
  importSharedUrls(urls: string[], tagIds?: string[]): Promise<void> {
    return this.parts.mobileShare.importSharedUrls(urls, tagIds);
  }
  retryFailedUrlInboxEntry = this.parts.inbox.retryFailedUrlInboxEntry;
  readonly failedUrlInboxAnchor = this.parts.inbox.failedUrlInboxAnchor;
  setIsFailedUrlInboxPopoverOpen =
    this.parts.inbox.setIsFailedUrlInboxPopoverOpen;
  removeFailedUrlInboxEntry = this.parts.inbox.removeFailedUrlInboxEntry;
  importSharedUrl(
    url: string,
    tagIds?: string[],
    expectedUserId?: string,
  ): Promise<void> {
    return this.parts.mobileShare.importSharedUrl(url, tagIds, expectedUserId);
  }
  updateDragSelection(
    current: { x: number; y: number },
    selectedIdsUnderLasso: string[],
  ) {
    return this.parts.selection.updateDragSelection(
      current,
      selectedIdsUnderLasso,
    );
  }
  cancelDragSelection() {
    return this.parts.selection.cancelDragSelection();
  }
  finishDragSelection(
    selectedIds: string[],
    options?: { mode: "append" | "replace" | "remove" },
  ) {
    return this.parts.selection.finishDragSelection(selectedIds, options);
  }
  patchScopedContentEntitySetFromCache =
    this.parts.scoped.patchScopedContentEntitySetFromCache;
  loadContent = this.parts.load.loadContent;
  loadMore = this.parts.load.loadMore;
  hasImportableQueryUrls(query?: string): boolean {
    return this.parts.query.hasImportableQueryUrls(query);
  }
  submitQuery = this.parts.query.submitQuery;
  submitDraftQuery = this.parts.query.submitDraftQuery;
  setQuery = this.parts.query.setQuery;
  setSearchDefinition = this.parts.query.setSearchDefinition;
  selectDashboardView = this.parts.views.selectDashboardView;
  selectDashboardContentScope = this.parts.views.selectDashboardContentScope;
  setStartDate = this.parts.filterUpdates.setStartDate;
  setEndDate = this.parts.filterUpdates.setEndDate;
  setRelativeTimeRange = this.parts.filterUpdates.setRelativeTimeRange;
  resetSearchFilters = this.parts.filterUpdates.resetSearchFilters;
  clearFilterSelections = this.parts.filterActions.clearFilterSelections;
  clearFilterSectionSelections =
    this.parts.filterActions.clearFilterSectionSelections;
  clearFilterSection = this.parts.filterActions.clearFilterSection;
  toggleContentType = this.parts.filterActions.toggleContentType;
  toggleTagId = this.parts.filterActions.toggleTagId;
  toggleXPostSaveTypeTag = this.parts.filterActions.toggleXPostSaveTypeTag;
  setNamedEntityFilterQuery =
    this.parts.filterOptions.setNamedEntityFilterQuery;
  toggleNamedEntityId = this.parts.filterOptions.toggleNamedEntityId;
  loadMoreNamedEntityFilters =
    this.parts.filterOptions.loadMoreNamedEntityFilters;
  submitNamedEntityFeedback =
    this.parts.filterOptions.submitNamedEntityFeedback;
  cycleTagFilterMode = this.parts.filterActions.cycleTagFilterMode;
  addTagFilterAndOpenSidebar =
    this.parts.filterActions.addTagFilterAndOpenSidebar;
  toggleFilters = this.parts.filterActions.toggleFilters;
  openFilters = this.parts.filterActions.openFilters;
  setDashboardFilterSidebarMode =
    this.parts.filterActions.setDashboardFilterSidebarMode;
  toggleDashboardFilterSidebarMode =
    this.parts.filterActions.toggleDashboardFilterSidebarMode;
  setSortBy = this.parts.view.setSortBy;
  setViewMode = this.parts.view.setViewMode;
  setGridMaxColumnCount = this.parts.view.setGridMaxColumnCount;
  setViewWidth = this.parts.container.setViewWidth;
  showNotes = this.parts.view.showNotes;
  hideNotes = this.parts.view.hideNotes;
  setRelevanceThreshold = this.parts.query.setRelevanceThreshold;
  confirmRelevanceThreshold = this.parts.query.confirmRelevanceThreshold;
  runHybridSearch = this.parts.query.runHybridSearch;
  deleteEntity = this.parts.mutations.deleteEntity;
  addTag = this.parts.mutations.addTag;
  addTags = this.parts.mutations.addTags;
  saveAnnotationToLibrary = this.parts.mutations.saveAnnotationToLibrary;
  saveUnsavedResult = this.parts.mutations.saveUnsavedResult;
  removeTag = this.parts.mutations.removeTag;
  setNotePrivate = this.parts.mutations.setNotePrivate;
  openResult = this.parts.mutations.openResult;
  annotateResult = this.parts.mutations.annotateResult;
  readonly resultCardActions = this.parts.mutations.resultCardActions;
  readonly resultCardActionsWithOpenNotes =
    this.parts.mutations.resultCardActionsWithOpenNotes;
  addContentEntitiesToCache = this.parts.mutations.addContentEntitiesToCache;
  openVideoMiniPlayer = this.parts.mutations.openVideoMiniPlayer;
  emitResultCardEvent = this.parts.mutations.emitResultCardEvent;
  getAllResults = this.parts.resultList.getAllResults;
  reportCommittedSearchResults =
    this.parts.resultList.reportCommittedSearchResults;
  setVisibleResultIds = this.parts.resultList.setVisibleResultIds;
  setGridNavigationItems = this.parts.resultList.setGridNavigationItems;
  focusResultIndex = this.parts.nav.focusResultIndex;
  clearFocusedResultSelection = this.parts.nav.clearFocusedResultSelection;
  getSelectedNavigableResultId = this.parts.nav.getSelectedNavigableResultId;
  navigateDown = this.parts.nav.navigateDown;
  navigateUp = this.parts.nav.navigateUp;
  navigateLeft = this.parts.nav.navigateLeft;
  navigateRight = this.parts.nav.navigateRight;
  getEntityUrl = this.parts.keyboard.getEntityUrl;
  getResultLinkUrl = this.parts.keyboard.getResultLinkUrl;
  handleSelect = this.parts.keyboard.handleSelect;
  handleSelectSummary = this.parts.keyboard.handleSelectSummary;
  handleYoutubeSegmentSelect = this.parts.keyboard.handleYoutubeSegmentSelect;
  handleKeyboardEvent = this.parts.keyboard.handleKeyboardEvent;
  handleComposerInputKeyboardEvent =
    this.parts.keyboard.handleComposerInputKeyboardEvent;
}
