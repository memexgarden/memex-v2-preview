import type { SearchStreamedSearch } from "./search-streamed-search";
import { Cause, Effect } from "effect";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchSourceParams } from "./search-source-params";
import type { SearchPerformanceTrigger } from "@app/common/features/search-performance/types";
import type { SearchResultSelection } from "./search-result-selection";
import type { SearchMobileShare } from "./search-mobile-share";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import type { SearchResultNavigation } from "./search-result-navigation";
import type { SearchResultKeyboard } from "./search-result-keyboard";
import type { SearchFilterUpdates } from "./search-filter-updates";
import type { SearchEventStreams } from "./search-event-streams";
import type { SearchTopBar } from "./search-top-bar";
import type { SearchQuerySubmissionResult } from "./search-logic-types";
import { getImportableWebUrls } from "./web-url-import";
import {
  isSharedSearchMode,
  mapSearchDefinitionToState,
} from "../../utils/search-shared-definition";
import type { SharedSearchScopeDefinition } from "@app/common/features/sharing/types";
import {
  DEFAULT_SEARCH_LIMIT,
  DEEP_SEARCH_RERANK_WINDOW,
} from "@app/common/features/search/utils/search-constants";
import { getSearchResultPageSize } from "@app/common/features/search/utils";
import { buildPostViewFilterScopeExpression } from "./filter-scope-expression";
import { normalizeErrorMessage } from "../utils/normalize-error-message";

/** What the query submission reads and changes in the SearchLogic. */
export interface SearchQuerySubmissionContext extends Pick<
  SearchLogicCore,
  | "deps"
  | "events"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "searchPerformance"
  | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    "activeSearchStreams" | "latestSearchId"
  >;
  readonly clearSummarySelection: () => void;
  readonly source: () => Pick<
    SearchSourceParams,
    "getActivePageScopeContentEntityId" | "getAllContentSearchSourceParams"
  >;
  readonly loadContentEffect: () => Effect.Effect<void, unknown>;
  readonly selection: () => Pick<
    SearchResultSelection,
    "setSelectionViewActive"
  >;
  readonly mobileShare: () => Pick<SearchMobileShare, "importSharedUrls">;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    "persistDashboardSearchState"
  >;
  readonly nav: () => Pick<
    SearchResultNavigation,
    "getSelectedNavigableResult"
  >;
  readonly keyboard: () => Pick<SearchResultKeyboard, "handleSelect">;
  readonly filterUpdates: () => Pick<
    SearchFilterUpdates,
    "applySearchFilterStateUpdates" | "runLatestFilterSidebarSearchAfterUiPaint"
  >;
  readonly streams: () => Pick<
    SearchEventStreams,
    "abortActiveSearchStreams" | "resetAnnotationHydrationTracking"
  >;
  readonly topBar: () => Pick<SearchTopBar, "shouldEnableRerankForSearchDepth">;
  readonly startStreamedSearch: SearchStreamedSearch["startStreamedSearch"];
}

/** Submits the query or imports the URLs in it, sets the query and the search definition and runs the hybrid search. */
export function createSearchQuerySubmission(ctx: SearchQuerySubmissionContext) {
  let hasPendingDraftQuerySubmit = false;

  const submitCurrentQueryEffect = () =>
    Effect.gen(function* () {
      if (
        ctx.source().getActivePageScopeContentEntityId() != null ||
        ctx.getState().searchMode === "lexical"
      ) {
        yield* ctx.loadContentEffect();
        return;
      }

      if (ctx.getState().query.trim() !== "") {
        yield* runHybridSearchEffect();
        return;
      }

      yield* ctx.loadContentEffect();
    });

  const hasImportableQueryUrls = (
    query: string = ctx.getState().query,
  ): boolean => {
    return getImportableWebUrls(query).length > 0;
  };

  const submitQueryEffect = (): Effect.Effect<
    SearchQuerySubmissionResult,
    unknown
  > =>
    Effect.gen(function* () {
      ctx.clearSummarySelection();
      if (
        isSharedSearchMode({
          ...ctx.deps,
          ...ctx.getInputs(),
        })
      ) {
        yield* submitCurrentQueryEffect();
        return "submitted";
      }

      const importableQueryUrls = getImportableWebUrls(ctx.getState().query);
      if (importableQueryUrls.length > 0) {
        ctx.selection().setSelectionViewActive(false);
        void ctx
          .mobileShare()
          .importSharedUrls(importableQueryUrls)
          .catch((error) => {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the import that the user started finishes also when the page has closed, so its failure is still logged.
            ctx.deps.services.logger.error("Failed to import shared URLs", {
              error,
            });
          });
        ctx.setState({
          query: "",
          draftQuery: "",
          selectedIndex: undefined,
          isVectorSearchRequired: false,
        });
        ctx.persist().persistDashboardSearchState();
        return "imported-urls";
      }

      yield* submitCurrentQueryEffect();
      return "submitted";
    });
  const submitQuery = () =>
    runSearch(submitQueryEffect(), ctx.getSignal(), "submitted" as const);

  const submitDraftQuery = async (): Promise<void> => {
    if (hasPendingDraftQuerySubmit) {
      return;
    }

    // The editor can surface the same Enter press through both keydown and
    // confirm callbacks, so coalesce synchronous duplicates into one submit.
    hasPendingDraftQuerySubmit = true;
    queueMicrotask(() => {
      hasPendingDraftQuerySubmit = false;
    });

    const selectedEntity = ctx.nav().getSelectedNavigableResult();
    if (selectedEntity) {
      ctx.keyboard().handleSelect(selectedEntity);
      return;
    }

    // No await until the search has set its loading state: React then
    // renders the new query and the skeleton in one commit, instead of
    // first re-rendering every old card with the new query.
    const nextQuery = ctx.getState().draftQuery;
    setQuery(nextQuery);

    if (nextQuery.trim().length === 0) {
      const selectedEntity = ctx.nav().getSelectedNavigableResult();
      if (selectedEntity) {
        ctx.keyboard().handleSelect(selectedEntity);
        return;
      }
    }

    await submitQuery();
  };

  const setQuery = (query: string): void => {
    if (ctx.getState().isSharedQueryLocked) {
      return;
    }

    if (ctx.getState().query === query) {
      return;
    }

    const trimmedQuery = query.trim();
    const isVectorSearchRequired =
      ctx.getState().searchMode === "hybrid" && trimmedQuery !== "";

    ctx.clearSummarySelection();
    ctx.selection().setSelectionViewActive(false);
    ctx.setState({
      query,
      draftQuery: query,
      selectedIndex: undefined,
      isVectorSearchRequired,
    });
    ctx.persist().persistDashboardSearchState();
  };

  const setSearchDefinitionEffect = (definition: SharedSearchScopeDefinition) =>
    Effect.gen(function* () {
      ctx.clearSummarySelection();
      const mappedState = mapSearchDefinitionToState(definition);
      const isVectorSearchRequired =
        ctx.getState().searchMode === "hybrid" &&
        mappedState.query.trim() !== "";

      ctx.selection().setSelectionViewActive(false);
      ctx.setState({
        query: mappedState.query,
        draftQuery: mappedState.draftQuery,
        selectedIndex: undefined,
        isVectorSearchRequired,
        startDate: mappedState.startDate,
        endDate: mappedState.endDate,
        relativeTimeRange: "all-time",
        contentTypes: mappedState.contentTypes,
        excludedContentTypes: mappedState.excludedContentTypes,
        selectedTagIds: mappedState.selectedTagIds,
        tagFilterMode: mappedState.tagFilterMode,
        sortBy: mappedState.sortBy,
      });
      ctx.events.emitDetached({ type: "stateChanged", state: ctx.getState() });
      yield* ctx.loadContentEffect();
    });

  const setRelevanceThreshold = (threshold: number) => {
    ctx.filterUpdates().applySearchFilterStateUpdates({
      relevanceThreshold: threshold,
    });
  };

  const confirmRelevanceThreshold = () => {
    if (ctx.getState().query.trim()) {
      ctx.searchPerformance.noteFilterChange();
      void ctx
        .filterUpdates()
        .runLatestFilterSidebarSearchAfterUiPaint(() =>
          runHybridSearch({ performance: "filter-change" }),
        );
    }
  };

  const runHybridSearchEffect = (
    options: { performance?: SearchPerformanceTrigger } = {},
  ) =>
    Effect.gen(function* () {
      const signal = ctx.getSignal();
      if (signal.aborted) {
        return;
      }
      ctx.clearSummarySelection();
      const searchId = ++ctx.runtime.latestSearchId;
      const performanceRequestId = ctx.searchPerformance.startSearch(
        options.performance ?? "submit",
      );
      if (ctx.runtime.activeSearchStreams.size > 0) {
        yield* Effect.promise(() => ctx.streams().abortActiveSearchStreams());
      }
      if (signal.aborted || searchId !== ctx.runtime.latestSearchId) {
        return;
      }
      ctx.streams().resetAnnotationHydrationTracking();
      ctx.setState({
        loadState: "running",
        loadMoreState: "pristine",
        errorMessage: null,
      });

      return yield* Effect.gen(function* () {
        const query = ctx.getState().query.trim();
        const pageSize = ctx.topBar().shouldEnableRerankForSearchDepth(query)
          ? DEFAULT_SEARCH_LIMIT
          : getSearchResultPageSize(query);
        const activePageScopeContentEntityId = ctx
          .source()
          .getActivePageScopeContentEntityId();
        const isPageScope = activePageScopeContentEntityId != null;
        const requestContentEntityIds =
          ctx.getInputs().contentEntitySet?.ids ??
          (activePageScopeContentEntityId != null
            ? [activePageScopeContentEntityId]
            : undefined);
        const allContentSearchSourceParams = ctx
          .source()
          .getAllContentSearchSourceParams();
        const scopeExpression =
          isPageScope || ctx.getState().selectedViewId
            ? undefined
            : buildPostViewFilterScopeExpression(ctx.getState());
        const { selectedViewId } = ctx.getState();

        yield* ctx.startStreamedSearch(
          {
            query,
            siteDomains: isPageScope ? [] : ctx.getState().selectedDomains,
            searchMode: "hybrid",
            enableRerank: ctx.topBar().shouldEnableRerankForSearchDepth(query),
            rerankWindow: DEEP_SEARCH_RERANK_WINDOW,
            ...(!isPageScope && ctx.getState().selectedNamedEntityIds.length > 0
              ? { namedEntityIds: ctx.getState().selectedNamedEntityIds }
              : {}),
            scopeExpression,
            ...(requestContentEntityIds
              ? { contentEntityIds: requestContentEntityIds }
              : {}),
            ...allContentSearchSourceParams,
            ...(!isPageScope && selectedViewId
              ? { viewIds: [selectedViewId] }
              : {}),
            sortBy: ctx.getState().sortBy,
            relevanceThreshold: ctx.getState().relevanceThreshold / 10,
            includeChunkContext: true,
            limit: pageSize,
            offset: 0,
          },
          {
            query,
            searchId,
            mode: "replace",
            performanceRequestId,
          },
        );
      }).pipe(
        Effect.catchCause((cause) => {
          if (signal.aborted || searchId !== ctx.runtime.latestSearchId)
            return Effect.void;
          const e = Cause.squash(cause);
          ctx.searchPerformance.markError(performanceRequestId);
          ctx.setState({
            loadState: "error",
            errorMessage: normalizeErrorMessage(e, "Search failed"),
          });
          return Effect.failCause(cause);
        }),
      );
    });

  const runHybridSearch = (...args: Parameters<typeof runHybridSearchEffect>) =>
    runSearch(runHybridSearchEffect(...args), ctx.getSignal(), undefined);

  return {
    submitCurrentQuery: () =>
      runSearch(submitCurrentQueryEffect(), ctx.getSignal(), undefined),
    hasImportableQueryUrls,
    submitQuery,
    submitDraftQuery,
    setQuery,
    setSearchDefinition: (definition: SharedSearchScopeDefinition) =>
      runSearch(
        setSearchDefinitionEffect(definition),
        ctx.getSignal(),
        undefined,
      ),
    setRelevanceThreshold,
    confirmRelevanceThreshold,
    runHybridSearch,
  };
}

export type SearchQuerySubmission = ReturnType<
  typeof createSearchQuerySubmission
>;
