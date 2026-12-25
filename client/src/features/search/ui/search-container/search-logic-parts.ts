import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import { createSearchSourceParams } from "./search-source-params";
import { createSearchResultMerges } from "./search-result-merges";
import { createSearchShareLinks } from "./search-share-links";
import { createSearchEventStreams } from "./search-event-streams";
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
import { createSearchResultDeletion } from "./search-result-deletion";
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

/** What the SearchLogic parts share: the Logic core and the runtime record. */
export interface SearchLogicPartsContext {
  readonly core: SearchLogicCore;
  readonly runtime: SearchLogicRuntime;
}

/**
 * Creates the SearchLogic parts and connects them. Each part gets narrow
 * getters for the parts it calls. The order is the creation order: a part
 * that reads another part when it is created comes after that part.
 */
export function createSearchLogicParts({
  core,
  runtime,
}: SearchLogicPartsContext) {
  const source = createSearchSourceParams({
    ...core,
  });
  const merges = createSearchResultMerges({
    ...core,
  });
  const share = createSearchShareLinks({
    ...core,
  });
  const streams = createSearchEventStreams({
    ...core,
    runtime: runtime,
    source: () => source,
  });
  const persist = createSearchDashboardPersistence({
    ...core,
    source: () => source,
  });
  const container = createSearchContainerWidth({
    ...core,
    runtime: runtime,
    setViewMode: (...args) => view.setViewMode(...args),
  });
  const view = createSearchViewSettings({
    ...core,
    clearSummarySelection: () => keyboard.clearSummarySelection(),
    handleSelectSummary: (entity) => keyboard.selectSummaryFromCard(entity),
    handleSelect: (...args) => keyboard.handleSelect(...args),
    applySearchFilterUpdates: (...args) =>
      filterUpdates.applySearchFilterUpdates(...args),
    persist: () => persist,
  });
  const related = createSearchRelatedContent({
    ...core,
    runtime: runtime,
    hydrateMissingTagEntities: (...args) =>
      results.hydrateMissingTagEntities(...args),
    streams: () => streams,
  });
  const results = createSearchResultProcessing({
    ...core,
    getSignal: streams.getSearchSignal,
    runtime: runtime,
    related: () => related,
  });
  const scoped = createSearchScopedContentSet({
    startSearch: streams.startSearch,
    ...core,
    runtime: runtime,
    results: () => results,
    loadContent: (...args) => load.loadContent(...args),
  });
  const inbox = createSearchFailedUrlInbox({
    ...core,
    merges: () => merges,
    recordUrlIngestionSuccess: (...args) =>
      mobileShare.recordUrlIngestionSuccess(...args),
  });
  const mobileShare = createSearchMobileShare({
    ...core,
    inbox: () => inbox,
  });
  const agent = createSearchExternalAgent({
    ...core,
    runtime: runtime,
    source: () => source,
    getSelectionState: (...args) => selection.getSelectionState(...args),
  });
  const selection = createSearchResultSelection({
    ...core,
    runtime: runtime,
    getNavigableResults: (...args) => nav.getNavigableResults(...args),
    deletion: () => deletion,
    saveTags: (...args) => mutations.saveTags(...args),
  });
  const deletion = createSearchResultDeletion({
    ...core,
    runtime: runtime,
    selection: () => selection,
  });
  const clipboard = createSearchResultClipboard({
    ...core,
    selection: () => selection,
    getEntityUrl: (...args) => keyboard.getEntityUrl(...args),
  });
  const mutations = createSearchResultMutations({
    ...core,
    deletion: () => deletion,
    selection: () => selection,
    merges: () => merges,
    getOpenSearchResultContext: (...args) =>
      keyboard.getOpenSearchResultContext(...args),
    agent: () => agent,
    addTagFilterAndOpenSidebar: (...args) =>
      filterActions.addTagFilterAndOpenSidebar(...args),
    inbox: () => inbox,
    view: () => view,
    submitNamedEntityFeedback: (...args) =>
      filterOptions.submitNamedEntityFeedback(...args),
  });
  const resultList = createSearchResultList({
    ...core,
    runtime: runtime,
    selection: () => selection,
  });
  const nav = createSearchResultNavigation({
    ...core,
    resultList: () => resultList,
    selection: () => selection,
    loadMore: (...args) => load.loadMore(...args),
  });
  const keyboard = createSearchResultKeyboard({
    ...core,
    runtime: runtime,
    mutations: () => mutations,
    nav: () => nav,
    submitQuery: (...args) => query.submitQuery(...args),
    submitCurrentQuery: (...args) => query.submitCurrentQuery(...args),
    submitDraftQuery: (...args) => query.submitDraftQuery(...args),
  });
  const filterOptions = createSearchFilterOptions({
    ...core,
    runtime: runtime,
    applySearchFilterUpdates: (...args) =>
      filterUpdates.applySearchFilterUpdates(...args),
  });
  const postInitial = createSearchPostInitialLoads({
    ...core,
    runtime: runtime,
    filterOptions: () => filterOptions,
    inbox: () => inbox,
    loadDashboardViews: (...args) => views.loadDashboardViews(...args),
  });
  const topBar = createSearchTopBar({
    ...core,
    runtime: runtime,
    clearSummarySelection: () => keyboard.clearSummarySelection(),
    keyboard: () => keyboard,
    setQuery: (...args) => query.setQuery(...args),
    persist: () => persist,
    runLatestFilterSidebarSearchAfterUiPaint: (...args) =>
      filterUpdates.runLatestFilterSidebarSearchAfterUiPaint(...args),
    loadContent: (...args) => load.loadContent(...args),
    postInitial: () => postInitial,
  });
  const loadTriggers = createSearchLoadTriggers({
    ...core,
    runtime: runtime,
    loadMore: (...args) => load.loadMore(...args),
    loadContent: (...args) => load.loadContent(...args),
    syncStateToCurrentSharedScope: (...args) =>
      views.syncStateToCurrentSharedScope(...args),
    getPendingDashboardViewDeepLinkId: (...args) =>
      views.getPendingDashboardViewDeepLinkId(...args),
    resolveInitialDashboardView: (...args) =>
      views.resolveInitialDashboardView(...args),
    postInitial: () => postInitial,
  });
  const filterUpdates = createSearchFilterUpdates({
    ...core,
    runtime: runtime,
    clearSummarySelection: () => keyboard.clearSummarySelection(),
    loadContent: (...args) => load.loadContent(...args),
    selection: () => selection,
    persist: () => persist,
    topBar: () => topBar,
    filterOptions: () => filterOptions,
  });
  const filterActions = createSearchFilterActions({
    ...core,
    filterUpdates: () => filterUpdates,
    postInitial: () => postInitial,
    persist: () => persist,
  });
  const views = createSearchDashboardViews({
    ...core,
    runtime: runtime,
    source: () => source,
    loadContent: (...args) => load.loadContent(...args),
    selection: () => selection,
    applyDashboardSearchCacheOverrides: (...args) =>
      initialLoad.applyDashboardSearchCacheOverrides(...args),
    filterUpdates: () => filterUpdates,
  });
  const query = createSearchQuerySubmission({
    ...core,
    runtime: runtime,
    clearSummarySelection: () => keyboard.clearSummarySelection(),
    source: () => source,
    loadContentEffect: () => load.loadContentEffect(),
    selection: () => selection,
    mobileShare: () => mobileShare,
    persist: () => persist,
    nav: () => nav,
    keyboard: () => keyboard,
    filterUpdates: () => filterUpdates,
    streams: () => streams,
    topBar: () => topBar,
    startStreamedSearch: (...args) => streamed.startStreamedSearch(...args),
  });
  const streamed = createSearchStreamedSearch({
    ...core,
    runtime: runtime,
    agent: () => agent,
    persist: () => persist,
    streams: () => streams,
    results: () => results,
    mutations: () => mutations,
    related: () => related,
    postInitial: () => postInitial,
  });
  const load = createSearchContentLoading({
    ...core,
    runtime: runtime,
    clearSummarySelection: () => keyboard.clearSummarySelection(),
    streams: () => streams,
    topBar: () => topBar,
    source: () => source,
    scoped: () => scoped,
    postInitial: () => postInitial,
    streamed: () => streamed,
    applyEntityEvent: (...args) => initialLoad.applyEntityEvent(...args),
  });
  const initialLoad = createSearchInitialUiState({
    ...core,
    runtime: runtime,
    filterOptions: () => filterOptions,
    filterUpdates: () => filterUpdates,
    persist: () => persist,
    merges: () => merges,
    mutations: () => mutations,
    container: () => container,
    streams: () => streams,
  });
  const inputs = createSearchInputSync({
    ...core,
    runtime: runtime,
    clearSummarySelection: () => keyboard.clearSummarySelection(),
    loadTriggers: () => loadTriggers,
    filterOptions: () => filterOptions,
    inbox: () => inbox,
    views: () => views,
    query: () => query,
    mobileShare: () => mobileShare,
    container: () => container,
    postInitial: () => postInitial,
    load: () => load,
    scoped: () => scoped,
    filterActions: () => filterActions,
    view: () => view,
  });
  const lifecycle = createSearchLogicInitialization({
    ...core,
    runtime: runtime,
    inputs: () => inputs,
    container: () => container,
    views: () => views,
    initialLoad: () => initialLoad,
    inbox: () => inbox,
    source: () => source,
    load: () => load,
    postInitial: () => postInitial,
    keyboard: () => keyboard,
    merges: () => merges,
    filterUpdates: () => filterUpdates,
  });
  return {
    source,
    merges,
    share,
    streams,
    persist,
    container,
    view,
    related,
    results,
    scoped,
    inbox,
    mobileShare,
    agent,
    selection,
    clipboard,
    mutations,
    resultList,
    nav,
    keyboard,
    filterOptions,
    postInitial,
    topBar,
    loadTriggers,
    filterUpdates,
    filterActions,
    views,
    query,
    streamed,
    load,
    initialLoad,
    inputs,
    lifecycle,
  };
}
