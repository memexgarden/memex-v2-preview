import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchLoadTriggers } from "./search-load-triggers";
import type { SearchFailedUrlInbox } from "./search-failed-url-inbox";
import type { SearchFilterOptions } from "./search-filter-options";
import type { SearchDashboardViews } from "./search-dashboard-views";
import type { SearchQuerySubmission } from "./search-query-submission";
import type { SearchMobileShare } from "./search-mobile-share";
import type { SearchContainerWidth } from "./search-container-width";
import type { SearchPostInitialLoads } from "./search-post-initial-loads";
import type { SearchContentLoading } from "./search-content-loading";
import type { SearchScopedContentSet } from "./search-scoped-content-set";
import type { SearchFilterActions } from "./search-filter-actions";
import type { SearchViewSettings } from "./search-view-settings";
import type {
  SearchLogicProps,
  SearchLogicState,
  SearchNotesViewState,
} from "./search-logic-types";
import { shouldRefreshSearchInputs } from "../../utils/search-input-refresh";
import { MOBILE_SHARE_EVENT_NAME } from "./mobile-share";
import { DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX } from "./search-logic-constants";
import { getSearchCurrentSharedDefinition } from "../../utils/search-shared-definition";
import { getSearchEntityTitle } from "../../utils/search-result-entities";

/** What the input synchronisation reads and changes in the SearchLogic. */
export interface SearchInputSyncContext extends Pick<
  SearchLogicCore,
  | "deps"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "plugins"
  | "registerCleanup"
  | "setState"
  | "subscribe"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "hasPendingLoadMoreRequest"
    | "hasUserChangedContentScope"
    | "lastNonPageContentScope"
    | "pendingScopeRefresh"
    | "warmUpSearchInFlight"
  >;
  readonly clearSummarySelection: () => void;
  readonly loadTriggers: () => Pick<
    SearchLoadTriggers,
    "refreshChangedSearchScope"
  >;
  readonly filterOptions: () => Pick<
    SearchFilterOptions,
    "loadNamedEntityFilterOptionsWhenVisible" | "reloadFilterOptionsForAccount"
  >;
  readonly inbox: () => Pick<
    SearchFailedUrlInbox,
    "reloadFailedUrlInboxForAccount"
  >;
  readonly views: () => Pick<SearchDashboardViews, "syncAvailableViews">;
  readonly query: () => Pick<
    SearchQuerySubmission,
    "setQuery" | "setSearchDefinition"
  >;
  readonly mobileShare: () => Pick<
    SearchMobileShare,
    "consumeMobileSharedUrls"
  >;
  readonly container: () => Pick<
    SearchContainerWidth,
    "holdContainerWidthForSidebarTransition"
  >;
  readonly postInitial: () => Pick<
    SearchPostInitialLoads,
    "releaseDeferredFilterSidebarData"
  >;
  readonly load: () => Pick<SearchContentLoading, "loadContent">;
  readonly scoped: () => Pick<
    SearchScopedContentSet,
    "patchScopedContentEntitySetFromCache"
  >;
  readonly filterActions: () => Pick<
    SearchFilterActions,
    "openFilters" | "toggleFilters"
  >;
  readonly view: () => Pick<SearchViewSettings, "hideNotes">;
}

/** Applies the initial and changed inputs of the search surface and notifies its observers of state changes. */
export function createSearchInputSync(ctx: SearchInputSyncContext) {
  let initialInputsApplied = false;
  let lastAppliedSearchDefinition: string | null = null;
  let lastAppliedSearchDefinitionSeedId: number | null = null;
  let lastAppliedQuerySeed: SearchLogicProps["externalQuerySeed"] = null;
  let lastFilterSidebarHoverOpenRequestKey: number | undefined;
  let lastFilterSidebarToggleRequestKey: number | undefined;
  let lastHideNotesKey: number | undefined;
  let lastEmittedViewMode: {
    viewMode: SearchLogicState["viewMode"];
    callback: SearchLogicProps["onViewModeChange"];
  } | null = null;
  let lastEmittedSearchDefinition: string | null = null;
  let lastEmittedNotesViewState: {
    callback: SearchLogicProps["onNotesViewStateChange"];
    key: string;
  } | null = null;
  let lastNotesViewContentEntity: unknown = undefined;
  let lastObservedLoadMoreState: Pick<
    SearchLogicState,
    "canLoadMore" | "loadMoreState"
  > | null = null;

  const onInputsChange = (previous: Readonly<SearchLogicProps>): void => {
    if (shouldRefreshSearchInputs(previous, ctx.getInputs())) {
      ctx.runtime.pendingScopeRefresh = true;
    }
    ctx.loadTriggers().refreshChangedSearchScope();
    reactToChangedInputs(previous);
  };

  /** Mount-time handling of the inputs that `reactToChangedInputs` follows. */
  const applyInitialInputs = (): void => {
    initialInputsApplied = true;
    const inputs = ctx.getInputs();
    lastFilterSidebarHoverOpenRequestKey =
      inputs.externalFilterSidebarHoverOpenRequestKey;
    lastFilterSidebarToggleRequestKey =
      inputs.externalFilterSidebarToggleRequestKey;
    lastHideNotesKey = inputs.externalHideNotesKey;
    ctx.registerCleanup(ctx.subscribe(() => notifyStateObservers()));
    ctx.registerCleanup(
      ctx.subscribe(
        ctx.filterOptions().loadNamedEntityFilterOptionsWhenVisible,
      ),
    );
    ctx.registerCleanup(
      ctx.plugins.filterFolding.subscribe(
        ctx.filterOptions().loadNamedEntityFilterOptionsWhenVisible,
      ),
    );
    // Initial session hydration does not replace an established account.
    let previousUserId = ctx.deps.globalLogic.state.user?.id ?? null;
    let previousHasAuthSession =
      ctx.deps.globalLogic.state.hasAuthSession ?? null;
    ctx.registerCleanup(
      ctx.deps.globalLogic.subscribe(() => {
        const nextUserId = ctx.deps.globalLogic.state.user?.id ?? null;
        const nextHasAuthSession =
          ctx.deps.globalLogic.state.hasAuthSession ?? null;
        const userChanged =
          (previousUserId !== null && nextUserId !== previousUserId) ||
          (previousHasAuthSession === true && nextHasAuthSession === false) ||
          (previousHasAuthSession === false &&
            (nextHasAuthSession === true ||
              (previousUserId === null && nextUserId !== null)));
        const isOtherUser = nextUserId !== previousUserId;
        previousUserId = nextUserId;
        previousHasAuthSession = nextHasAuthSession;
        if (userChanged) {
          ctx.clearSummarySelection();
          ctx.filterOptions().reloadFilterOptionsForAccount();
        }
        if (isOtherUser) ctx.inbox().reloadFailedUrlInboxForAccount();
        // The notes view title comes from the cached entity, so a cache
        // write that replaces that entity notifies the observers again.
        const contentEntityId = ctx.getState().notesContentViewId;
        if (
          contentEntityId != null &&
          ctx.deps.globalLogic.state.contentEntities[contentEntityId] !==
            lastNotesViewContentEntity
        ) {
          notifyStateObservers();
        }
      }),
    );
    ctx.views().syncAvailableViews(inputs.availableViews ?? []);
    patchScopedContentEntitySetIfNeeded();
    if (inputs.initialQuery !== undefined) {
      ctx.query().setQuery(inputs.initialQuery);
    }
    applyInitialSearchDefinition();
    applyExternalSearchDefinitionSeed();
    notifyStateObservers();
    applyExternalQuerySeed();
    void ctx.mobileShare().consumeMobileSharedUrls();
    const handleMobileShare = () => {
      void ctx.mobileShare().consumeMobileSharedUrls();
    };
    window.addEventListener(MOBILE_SHARE_EVENT_NAME, handleMobileShare);
    ctx.registerCleanup(() =>
      window.removeEventListener(MOBILE_SHARE_EVENT_NAME, handleMobileShare),
    );
  };

  const triggerDashboardSearchWarmUp = async (): Promise<void> => {
    if (
      ctx.runtime.warmUpSearchInFlight ||
      ctx.getInputs().displayContext !== "dashboard" ||
      typeof ctx.deps.bgModules.search.warmUpSearch !== "function"
    ) {
      return;
    }
    const signal = ctx.getSignal();
    await runSearch(
      Effect.suspend(() => {
        ctx.runtime.warmUpSearchInFlight = true;
        return cacheRead(() => ctx.deps.bgModules.search.warmUpSearch());
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            ctx.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "search-dashboard-warm-up-failed",
                errorClass: "yellow",
              },
            });
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            ctx.runtime.warmUpSearchInFlight = false;
          }),
        ),
      ),
      signal,
      undefined,
    );
  };

  const reactToChangedInputs = (previous: Readonly<SearchLogicProps>): void => {
    // Changes before initialization are covered by `applyInitialInputs`.
    if (!initialInputsApplied) {
      return;
    }
    const inputs = ctx.getInputs();
    if (
      previous.controlledFilterSidebarState != null &&
      previous.controlledFilterSidebarState.isOpen !==
        inputs.controlledFilterSidebarState?.isOpen
    ) {
      ctx.container().holdContainerWidthForSidebarTransition();
      if (inputs.controlledFilterSidebarState?.isOpen === true) {
        ctx.postInitial().releaseDeferredFilterSidebarData();
      }
    }
    if (previous.availableViews !== inputs.availableViews) {
      ctx.views().syncAvailableViews(inputs.availableViews ?? []);
    }
    if (
      previous.contentEntitySet?.key !== inputs.contentEntitySet?.key ||
      previous.contentEntitySet?.updateMode !==
        inputs.contentEntitySet?.updateMode ||
      previous.contentEntitySet?.ids.join("\0") !==
        inputs.contentEntitySet?.ids.join("\0") ||
      previous.contentEntitySetLoadState !== inputs.contentEntitySetLoadState ||
      previous.contentEntitySetEntityReadinessKey !==
        inputs.contentEntitySetEntityReadinessKey
    ) {
      patchScopedContentEntitySetIfNeeded();
    }
    applyFilterSidebarRequests();
    if (previous.initialQuery !== inputs.initialQuery) {
      if (inputs.initialQuery !== undefined) {
        ctx.query().setQuery(inputs.initialQuery);
      }
    }
    if (previous.initialSearchDefinition !== inputs.initialSearchDefinition) {
      applyInitialSearchDefinition();
    }
    applyExternalSearchDefinitionSeed();
    handlePageContentScopeChange(previous);
    notifyStateObservers();
    applyExternalQuerySeed();
    applyHideNotesRequest();
  };

  const handlePageContentScopeChange = (
    previous: Readonly<SearchLogicProps>,
  ): void => {
    const previousPageId =
      previous.pageScopeContentEntityId?.trim() || undefined;
    const nextPageId =
      ctx.getInputs().pageScopeContentEntityId?.trim() || undefined;
    const previousDefaultScope = previous.defaultSearchContentScope;
    const nextDefaultScope = ctx.getInputs().defaultSearchContentScope;

    if (
      previousPageId === nextPageId &&
      previousDefaultScope === nextDefaultScope
    ) {
      return;
    }

    if (ctx.getState().selectedContentScope === "page") {
      if (nextPageId == null) {
        ctx.setState({
          selectedContentScope: ctx.runtime.lastNonPageContentScope,
        });
        void ctx.load().loadContent();
      } else if (nextPageId !== previousPageId) {
        void ctx.load().loadContent();
      }
      return;
    }

    if (
      nextDefaultScope === "page" &&
      !ctx.runtime.hasUserChangedContentScope &&
      ctx.getState().selectedViewId == null &&
      nextPageId != null
    ) {
      ctx.setState({
        selectedContentScope: "page",
      });
      void ctx.load().loadContent();
    }
  };

  const patchScopedContentEntitySetIfNeeded = (): void => {
    if (ctx.getInputs().contentEntitySet?.updateMode !== "patch") {
      return;
    }
    void ctx
      .scoped()
      .patchScopedContentEntitySetFromCache()
      .catch(() => undefined);
  };

  const isDashboardFilterSidebarLocked = (): boolean => {
    const inputs = ctx.getInputs();
    if (inputs.displayContext !== "dashboard") {
      return false;
    }
    const dashboardViewType = inputs.dashboardViewType ?? "desktop";
    const isSingleColumnDashboard =
      dashboardViewType === "mobilePhone" ||
      (dashboardViewType === "mobileTablet" &&
        inputs.dashboardOrientation === "portrait");
    const availableWidth =
      inputs.dashboardViewportWidth == null
        ? ctx.getState().containerWidth
        : Math.min(
            inputs.dashboardViewportWidth,
            ctx.getState().containerWidth,
          );
    if (
      isSingleColumnDashboard ||
      availableWidth < DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX
    ) {
      return false;
    }
    return ctx.getState().dashboardFilterSidebarMode === "locked";
  };

  const applyFilterSidebarRequests = (): void => {
    const inputs = ctx.getInputs();
    const hoverOpenRequestKey = inputs.externalFilterSidebarHoverOpenRequestKey;
    if (
      hoverOpenRequestKey != null &&
      lastFilterSidebarHoverOpenRequestKey !== hoverOpenRequestKey
    ) {
      lastFilterSidebarHoverOpenRequestKey = hoverOpenRequestKey;
      if (
        inputs.controlledFilterSidebarState == null &&
        !isDashboardFilterSidebarLocked()
      ) {
        ctx.filterActions().openFilters();
      }
    }
    const toggleRequestKey = inputs.externalFilterSidebarToggleRequestKey;
    if (
      toggleRequestKey != null &&
      lastFilterSidebarToggleRequestKey !== toggleRequestKey
    ) {
      lastFilterSidebarToggleRequestKey = toggleRequestKey;
      if (
        inputs.controlledFilterSidebarState == null &&
        isDashboardFilterSidebarLocked()
      ) {
        ctx.filterActions().toggleFilters();
      }
    }
  };

  const applyInitialSearchDefinition = (): void => {
    const definition = ctx.getInputs().initialSearchDefinition;
    if (definition == null) {
      return;
    }
    const serializedDefinition = JSON.stringify(definition);
    if (lastAppliedSearchDefinition === serializedDefinition) {
      return;
    }
    lastAppliedSearchDefinition = serializedDefinition;
    void ctx.query().setSearchDefinition(definition);
  };

  const applyExternalSearchDefinitionSeed = (): void => {
    const seed = ctx.getInputs().externalSearchDefinitionSeed;
    if (seed == null || lastAppliedSearchDefinitionSeedId === seed.id) {
      return;
    }
    lastAppliedSearchDefinitionSeedId = seed.id;
    void ctx.query().setSearchDefinition(seed.definition);
  };

  const applyExternalQuerySeed = (): void => {
    const seed = ctx.getInputs().externalQuerySeed;
    if (seed == null || lastAppliedQuerySeed === seed) {
      return;
    }
    lastAppliedQuerySeed = seed;
    ctx.query().setQuery(seed.query);
  };

  const applyHideNotesRequest = (): void => {
    const hideNotesKey = ctx.getInputs().externalHideNotesKey;
    if (hideNotesKey == null) {
      return;
    }
    if (lastHideNotesKey == null) {
      lastHideNotesKey = hideNotesKey;
      return;
    }
    if (lastHideNotesKey !== hideNotesKey) {
      lastHideNotesKey = hideNotesKey;
      ctx.view().hideNotes();
    }
  };

  /**
   * Tells the parent about state it follows: the view mode, the shareable
   * search definition and the inline notes view. Runs after each state
   * change and when the callbacks or the entities change.
   */
  const notifyStateObservers = (): void => {
    const inputs = ctx.getInputs();
    const state = ctx.getState();
    if (
      lastObservedLoadMoreState?.canLoadMore !== state.canLoadMore ||
      lastObservedLoadMoreState.loadMoreState !== state.loadMoreState
    ) {
      lastObservedLoadMoreState = {
        canLoadMore: state.canLoadMore,
        loadMoreState: state.loadMoreState,
      };
      if (state.loadMoreState !== "running") {
        ctx.runtime.hasPendingLoadMoreRequest = false;
      }
    }
    if (
      lastEmittedViewMode?.viewMode !== state.viewMode ||
      lastEmittedViewMode.callback !== inputs.onViewModeChange
    ) {
      lastEmittedViewMode = {
        viewMode: state.viewMode,
        callback: inputs.onViewModeChange,
      };
      inputs.onViewModeChange?.(state.viewMode);
    }
    if (inputs.onSearchDefinitionChange != null) {
      const definition = getSearchCurrentSharedDefinition(state);
      const serializedDefinition = JSON.stringify(definition);
      if (lastEmittedSearchDefinition !== serializedDefinition) {
        lastEmittedSearchDefinition = serializedDefinition;
        inputs.onSearchDefinitionChange(definition);
      }
    }
    const onNotesViewStateChange = inputs.onNotesViewStateChange;
    if (onNotesViewStateChange != null) {
      const contentEntityId = state.notesContentViewId;
      const contentEntity =
        contentEntityId != null
          ? ctx.deps.globalLogic.state.contentEntities[contentEntityId]
          : undefined;
      lastNotesViewContentEntity = contentEntity;
      const notesViewState: SearchNotesViewState | null =
        contentEntityId == null
          ? null
          : {
              contentEntityId,
              title:
                contentEntity != null
                  ? getSearchEntityTitle(contentEntity)
                  : undefined,
              canNavigateBack: state.notesContentViewStack.length > 1,
            };
      const key = JSON.stringify(notesViewState);
      if (
        lastEmittedNotesViewState?.callback !== onNotesViewStateChange ||
        lastEmittedNotesViewState.key !== key
      ) {
        lastEmittedNotesViewState = {
          callback: onNotesViewStateChange,
          key,
        };
        onNotesViewStateChange(notesViewState);
      }
    }
  };

  return { onInputsChange, applyInitialInputs, triggerDashboardSearchWarmUp };
}

export type SearchInputSync = ReturnType<typeof createSearchInputSync>;
