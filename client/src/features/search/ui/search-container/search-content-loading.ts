import { Cause, Effect } from "effect";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchEventStreams } from "./search-event-streams";
import type { SearchTopBar } from "./search-top-bar";
import type { SearchSourceParams } from "./search-source-params";
import type { SearchScopedContentSet } from "./search-scoped-content-set";
import type { SearchPostInitialLoads } from "./search-post-initial-loads";
import type { SearchStreamedSearch } from "./search-streamed-search";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SearchPerformanceTrigger } from "@app/common/features/search-performance/types";
import {
  DEFAULT_SEARCH_LIMIT,
  DEEP_SEARCH_RERANK_WINDOW,
} from "@app/common/features/search/utils/search-constants";
import { getSearchResultPageSize } from "@app/common/features/search/utils";
import {
  buildPostViewFilterScopeExpression,
  areAllFilterableContentTypesExcluded,
} from "./filter-scope-expression";
import { getInitialScopedContentEntitySetState } from "../../utils/scoped-content-entity-set-cache";
import { normalizeErrorMessage } from "../utils/normalize-error-message";

/** What the content loading reads and changes in the SearchLogic. */
export interface SearchContentLoadingContext extends Pick<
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
    | "latestSearchId"
    | "libraryBrowseCursor"
    | "pendingEntityEvents"
  >;
  readonly clearSummarySelection: () => void;
  readonly streams: () => Pick<
    SearchEventStreams,
    "abortActiveSearchStreams" | "resetAnnotationHydrationTracking"
  >;
  readonly topBar: () => Pick<SearchTopBar, "shouldEnableRerankForSearchDepth">;
  readonly source: () => Pick<
    SearchSourceParams,
    | "getActivePageScopeContentEntityId"
    | "getAllContentSearchSourceParams"
    | "hasExplicitEmptyDashboardSourceFilter"
  >;
  readonly scoped: () => Pick<
    SearchScopedContentSet,
    "loadScopedContentEntitySetFromCache"
  >;
  readonly postInitial: () => Pick<
    SearchPostInitialLoads,
    "markInitialSearchSettled"
  >;
  readonly streamed: () => Pick<SearchStreamedSearch, "startStreamedSearch">;
  readonly applyEntityEvent: (event: {
    type: "entityCreated" | "entityUpdated";
    entity: ContentEntity;
  }) => void;
}

/** Loads the first page of results for the current filters and loads more pages. */
export function createSearchContentLoading(ctx: SearchContentLoadingContext) {
  /**
   * `reuseSearchSession` marks a search that only changes the filters of
   * the query already shown, so the server may answer it from that query's
   * stored result list. False explicitly refreshes even an exact rerank.
   * `performance` names what started the search, when the default (a filter
   * change for `reuseSearchSession`, else a submit) is wrong.
   */
  const loadContentEffect = (
    options: {
      reuseSearchSession?: boolean;
      performance?: SearchPerformanceTrigger;
    } = {},
  ) =>
    Effect.gen(function* () {
      const signal = ctx.getSignal();
      if (signal.aborted) {
        return;
      }
      ctx.clearSummarySelection();
      const searchId = ++ctx.runtime.latestSearchId;
      const performanceRequestId = ctx.searchPerformance.startSearch(
        options.performance ??
          (options.reuseSearchSession === true ? "filter-change" : "submit"),
      );
      const pendingEntityEvents = [...(ctx.runtime.pendingEntityEvents ?? [])];
      ctx.runtime.pendingEntityEvents = pendingEntityEvents;
      return yield* Effect.gen(function* () {
        if (ctx.runtime.activeSearchStreams.size > 0) {
          yield* Effect.promise(() => ctx.streams().abortActiveSearchStreams());
        }
        if (signal.aborted || searchId !== ctx.runtime.latestSearchId) {
          return;
        }
        ctx.streams().resetAnnotationHydrationTracking();
        const query = ctx.getState().query.trim();
        const runtimeQuery = query;
        const pageSize = ctx
          .topBar()
          .shouldEnableRerankForSearchDepth(runtimeQuery)
          ? DEFAULT_SEARCH_LIMIT
          : getSearchResultPageSize(runtimeQuery);
        const activePageScopeContentEntityId = ctx
          .source()
          .getActivePageScopeContentEntityId();
        const isPageScope = activePageScopeContentEntityId != null;
        const shouldUseLexicalSearchMode =
          isPageScope || ctx.getState().searchMode === "lexical";
        const scopedContentEntityIds = ctx.getInputs().contentEntitySet?.ids;
        const requestContentEntityIds =
          scopedContentEntityIds ??
          (activePageScopeContentEntityId != null
            ? [activePageScopeContentEntityId]
            : undefined);
        const hasExplicitEmptySourceFilter = ctx
          .source()
          .hasExplicitEmptyDashboardSourceFilter();
        const allContentSearchSourceParams = ctx
          .source()
          .getAllContentSearchSourceParams();
        const scopeExpression = isPageScope
          ? undefined
          : buildPostViewFilterScopeExpression({
              selectedViewScope: ctx.getState().selectedViewScope,
              selectedTagIds: ctx.getState().selectedTagIds,
              tagFilterMode: ctx.getState().tagFilterMode,
              contentTypes: ctx.getState().contentTypes,
              excludedContentTypes: ctx.getState().excludedContentTypes,
              startDate: ctx.getState().startDate,
              endDate: ctx.getState().endDate,
            });
        if (ctx.getInputs().contentEntitySetLoadState === "running") {
          ctx.setState({
            filteredResults: [],
            snippets: {},
            selectedIndex: undefined,
            canLoadMore: false,
            activeSearchSessionId: undefined,
            activeSearchNextOffset: undefined,
            loadState: "running",
            loadMoreState: "pristine",
            annotationHydrationState: "idle",
            searchResultReferencesByContentEntityId: {},
            errorMessage: null,
          });
          return;
        }
        if (
          scopedContentEntityIds &&
          query.length === 0 &&
          ctx.getState().selectedDomains.length === 0
        ) {
          const initialScopedState = getInitialScopedContentEntitySetState(
            { ...ctx.deps, ...ctx.getInputs() },
            {
              query,
              contentTypes: ctx.getState().contentTypes,
              excludedContentTypes: ctx.getState().excludedContentTypes,
              selectedTagIds: ctx.getState().selectedTagIds,
              tagFilterMode: ctx.getState().tagFilterMode,
              startDate: ctx.getState().startDate,
              endDate: ctx.getState().endDate,
              sortBy: ctx.getState().sortBy,
            },
          );
          if (initialScopedState) {
            ctx.setState({
              ...initialScopedState,
              selectedIndex: undefined,
              loadMoreState: "pristine",
              activeSearchSessionId: undefined,
              activeSearchNextOffset: undefined,
              errorMessage: null,
            });
            ctx.scoped().loadScopedContentEntitySetFromCache({
              searchId,
              offset: 0,
              mode: "replace",
            });
            if (!signal.aborted && searchId === ctx.runtime.latestSearchId) {
              ctx.postInitial().markInitialSearchSettled();
            }
            return;
          }
          if (scopedContentEntityIds.length > 0) {
            ctx.setState({
              filteredResults: [],
              snippets: {},
              selectedIndex: undefined,
              canLoadMore: false,
              activeSearchSessionId: undefined,
              activeSearchNextOffset: undefined,
              loadState: "running",
              loadMoreState: "pristine",
              annotationHydrationState: "idle",
              searchResultReferencesByContentEntityId: {},
              errorMessage: null,
            });
            return;
          }
        }

        ctx.setState({
          loadState: "running",
          loadMoreState: "pristine",
          canLoadMore: false,
          activeSearchSessionId: undefined,
          activeSearchNextOffset: undefined,
          errorMessage: null,
          searchResultReferencesByContentEntityId: {},
        });

        if (
          hasExplicitEmptySourceFilter ||
          areAllFilterableContentTypesExcluded(
            ctx.getState().excludedContentTypes,
          ) ||
          (scopedContentEntityIds && scopedContentEntityIds.length === 0)
        ) {
          ctx.setState({
            filteredResults: [],
            snippets: {},
            selectedIndex: undefined,
            canLoadMore: false,
            activeSearchSessionId: undefined,
            activeSearchNextOffset: undefined,
            loadState: "success",
            annotationHydrationState: "success",
          });
          // No request was sent: an empty source answers itself.
          ctx.searchPerformance.discardSearch(performanceRequestId);
          ctx.postInitial().markInitialSearchSettled();
          return;
        }
        if (
          scopedContentEntityIds &&
          query.length === 0 &&
          ctx.getState().selectedDomains.length === 0
        ) {
          ctx.scoped().loadScopedContentEntitySetFromCache({
            searchId,
            offset: 0,
            mode: "replace",
          });
          if (!signal.aborted && searchId === ctx.runtime.latestSearchId) {
            ctx.postInitial().markInitialSearchSettled();
          }
          return;
        }

        const { selectedViewId } = ctx.getState();
        yield* ctx.streamed().startStreamedSearch(
          {
            query: runtimeQuery || undefined,
            siteDomains: isPageScope ? [] : ctx.getState().selectedDomains,
            ...(options.reuseSearchSession != null
              ? { reuseSearchSession: options.reuseSearchSession }
              : {}),
            ...(shouldUseLexicalSearchMode
              ? { searchMode: "lexical" as const }
              : {
                  searchMode: "hybrid" as const,
                  enableRerank: ctx
                    .topBar()
                    .shouldEnableRerankForSearchDepth(runtimeQuery),
                  rerankWindow: DEEP_SEARCH_RERANK_WINDOW,
                }),
            ...(!isPageScope && ctx.getState().selectedNamedEntityIds.length > 0
              ? { namedEntityIds: ctx.getState().selectedNamedEntityIds }
              : {}),
            ...(scopeExpression ? { scopeExpression } : {}),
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
            persistForBoot: true,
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
          ctx.postInitial().markInitialSearchSettled();
          return Effect.failCause(cause);
        }),
        Effect.ensuring(
          Effect.sync(() => {
            if (ctx.runtime.pendingEntityEvents === pendingEntityEvents) {
              ctx.runtime.pendingEntityEvents = null;
              if (!signal.aborted && searchId === ctx.runtime.latestSearchId)
                pendingEntityEvents.forEach(ctx.applyEntityEvent);
            }
          }),
        ),
      );
    });

  const loadMoreEffect = () =>
    Effect.gen(function* () {
      const signal = ctx.getSignal();
      if (
        signal.aborted ||
        ctx.getState().loadState === "running" ||
        ctx.getState().loadMoreState === "running" ||
        ctx.getState().loadMoreState === "error" ||
        !ctx.getState().canLoadMore
      ) {
        return;
      }
      if (ctx.getInputs().contentEntitySet?.ids.length === 0) {
        return;
      }
      if (ctx.source().hasExplicitEmptyDashboardSourceFilter()) {
        return;
      }

      const searchId = ctx.runtime.latestSearchId;
      const performanceRequestId = ctx.searchPerformance.startPage(
        ctx.getState().activeSearchNextOffset ??
          ctx.getState().filteredResults.length,
        searchId,
      );
      ctx.setState({ loadMoreState: "running" });

      return yield* Effect.gen(function* () {
        const query = ctx.getState().query.trim();
        const runtimeQuery = query;
        const pageSize = ctx
          .topBar()
          .shouldEnableRerankForSearchDepth(runtimeQuery)
          ? DEFAULT_SEARCH_LIMIT
          : getSearchResultPageSize(runtimeQuery);
        const activePageScopeContentEntityId = ctx
          .source()
          .getActivePageScopeContentEntityId();
        const isPageScope = activePageScopeContentEntityId != null;
        const shouldUseLexicalSearchMode =
          isPageScope || ctx.getState().searchMode === "lexical";
        const requestContentEntityIds =
          ctx.getInputs().contentEntitySet?.ids ??
          (activePageScopeContentEntityId != null
            ? [activePageScopeContentEntityId]
            : undefined);
        const allContentSearchSourceParams = ctx
          .source()
          .getAllContentSearchSourceParams();
        const scopeExpression = isPageScope
          ? undefined
          : buildPostViewFilterScopeExpression({
              selectedViewScope: ctx.getState().selectedViewScope,
              selectedTagIds: ctx.getState().selectedTagIds,
              tagFilterMode: ctx.getState().tagFilterMode,
              contentTypes: ctx.getState().contentTypes,
              excludedContentTypes: ctx.getState().excludedContentTypes,
              startDate: ctx.getState().startDate,
              endDate: ctx.getState().endDate,
            });
        if (
          ctx.getInputs().contentEntitySet?.ids &&
          query.length === 0 &&
          ctx.getState().selectedDomains.length === 0
        ) {
          ctx.scoped().loadScopedContentEntitySetFromCache({
            searchId,
            offset: ctx.getState().filteredResults.length,
            mode: "append",
          });
          return;
        }

        const { selectedViewId } = ctx.getState();
        yield* ctx.streamed().startStreamedSearch(
          {
            query: runtimeQuery || undefined,
            siteDomains: isPageScope ? [] : ctx.getState().selectedDomains,
            searchSessionId: shouldUseLexicalSearchMode
              ? undefined
              : ctx.getState().activeSearchSessionId,
            reuseSearchSession: true,
            searchMode: shouldUseLexicalSearchMode ? "lexical" : "hybrid",
            ...(shouldUseLexicalSearchMode
              ? {}
              : {
                  enableRerank: ctx
                    .topBar()
                    .shouldEnableRerankForSearchDepth(runtimeQuery),
                  rerankWindow: DEEP_SEARCH_RERANK_WINDOW,
                }),
            ...(!isPageScope && ctx.getState().selectedNamedEntityIds.length > 0
              ? { namedEntityIds: ctx.getState().selectedNamedEntityIds }
              : {}),
            ...(scopeExpression ? { scopeExpression } : {}),
            ...(requestContentEntityIds
              ? {
                  contentEntityIds: requestContentEntityIds,
                }
              : {}),
            ...allContentSearchSourceParams,
            ...(!isPageScope && selectedViewId
              ? { viewIds: [selectedViewId] }
              : {}),
            sortBy: ctx.getState().sortBy,
            relevanceThreshold: ctx.getState().relevanceThreshold / 10,
            includeChunkContext: true,
            limit: pageSize,
            libraryBrowseCursor: ctx.runtime.libraryBrowseCursor,
            offset:
              ctx.getState().activeSearchNextOffset ??
              ctx.getState().filteredResults.length,
          },
          {
            query,
            searchId,
            mode: "append",
            performanceRequestId,
          },
        );
      }).pipe(
        Effect.catchCause((cause) => {
          if (signal.aborted || searchId !== ctx.runtime.latestSearchId)
            return Effect.void;
          ctx.searchPerformance.markError(performanceRequestId);
          ctx.setState({ loadMoreState: "error" });
          return Effect.failCause(cause);
        }),
      );
    });

  return {
    loadContentEffect,
    loadContent: (...args: Parameters<typeof loadContentEffect>) =>
      runSearch(loadContentEffect(...args), ctx.getSignal(), undefined),
    loadMore: () => runSearch(loadMoreEffect(), ctx.getSignal(), undefined),
  };
}

export type SearchContentLoading = ReturnType<
  typeof createSearchContentLoading
>;
