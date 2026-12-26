import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchResultProcessing } from "./search-result-processing";
import type { SearchPerformanceTrigger } from "@app/common/features/search-performance/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  getScopedContentEntitySetCacheSnapshot,
  getScopedContentEntityReferencesFromCache,
} from "../../utils/scoped-content-entity-set-cache";
import { DEFAULT_SEARCH_LIMIT } from "@app/common/features/search/utils/search-constants";

/** What the scoped content set reads and changes in the SearchLogic. */
export interface SearchScopedContentSetContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getState" | "setState"
> {
  readonly startSearch: () => number;
  readonly runtime: Pick<SearchLogicRuntime, "latestSearchId">;
  readonly results: () => Pick<
    SearchResultProcessing,
    "hydrateSearchResultOptionalData" | "processSearchResults"
  >;
  readonly loadContent: (options?: {
    reuseSearchSession?: boolean;
    performance?: SearchPerformanceTrigger;
  }) => Promise<void>;
}

/** Loads and patches the results of a scoped content entity set from the cache. */
export function createSearchScopedContentSet(
  ctx: SearchScopedContentSetContext,
) {
  const getScopedContentEntitySetResults = (): ContentEntity[] => {
    return getScopedContentEntitySetCacheSnapshot(
      { ...ctx.deps, ...ctx.getInputs() },
      {
        contentTypes: ctx.getState().contentTypes,
        excludedContentTypes: ctx.getState().excludedContentTypes,
        selectedTagIds: ctx.getState().selectedTagIds,
        tagFilterMode: ctx.getState().tagFilterMode,
        startDate: ctx.getState().startDate,
        endDate: ctx.getState().endDate,
        sortBy: ctx.getState().sortBy,
      },
    ).entities;
  };

  const loadScopedContentEntitySetFromCache = (params: {
    searchId: number;
    offset: number;
    mode: "replace" | "append";
  }): void => {
    const results = getScopedContentEntitySetResults();
    const page = results.slice(
      params.offset,
      params.offset + DEFAULT_SEARCH_LIMIT,
    );
    const processed = ctx
      .results()
      .processSearchResults(page, "", params.searchId);
    if (!processed || params.searchId !== ctx.runtime.latestSearchId) {
      return;
    }
    const scopedReferences = getScopedContentEntityReferencesFromCache(
      { ...ctx.deps, ...ctx.getInputs() },
      page,
    );

    if (params.mode === "replace") {
      ctx.setState({
        filteredResults: processed.results,
        goodMatchResultIds: undefined,
        snippets: processed.snippets,
        selectedIndex: undefined,
        canLoadMore: results.length > params.offset + page.length,
        loadState: "success",
        loadMoreState: "pristine",
        annotationHydrationState: scopedReferences.hasAllReferences
          ? "success"
          : "partial-error",
        searchResultReferencesByContentEntityId:
          scopedReferences.referencesByContentEntityId,
        errorMessage: null,
      });
      ctx.results().hydrateSearchResultOptionalData({
        results: processed.results,
        searchId: params.searchId,
      });
      return;
    }

    ctx.setState({
      filteredResults: [
        ...ctx.getState().filteredResults,
        ...processed.results,
      ],
      snippets: {
        ...ctx.getState().snippets,
        ...processed.snippets,
      },
      canLoadMore: results.length > params.offset + page.length,
      loadMoreState: "success",
      annotationHydrationState: scopedReferences.hasAllReferences
        ? ctx.getState().annotationHydrationState
        : "partial-error",
      searchResultReferencesByContentEntityId: {
        ...ctx.getState().searchResultReferencesByContentEntityId,
        ...scopedReferences.referencesByContentEntityId,
      },
    });
    ctx.results().hydrateSearchResultOptionalData({
      results: processed.results,
      searchId: params.searchId,
    });
  };

  const patchScopedContentEntitySetFromCache = async (): Promise<void> => {
    const contentEntitySet = ctx.getInputs().contentEntitySet;
    const scopedContentEntityIds = contentEntitySet?.ids;
    if (
      !contentEntitySet ||
      !scopedContentEntityIds ||
      contentEntitySet.updateMode !== "patch" ||
      ctx.getState().query.trim().length > 0
    ) {
      return;
    }

    if (
      ctx.getState().filteredResults.length === 0 &&
      ctx.getState().loadState !== "success"
    ) {
      await ctx.loadContent();
      return;
    }

    if (scopedContentEntityIds.length === 0) {
      if (
        ctx.getInputs().contentEntitySetLoadState === "running" ||
        ctx.getInputs().contentEntitySetLoadState === "pristine"
      ) {
        if (ctx.getState().filteredResults.length > 0) {
          return;
        }
        ctx.setState({
          loadState: "running",
          loadMoreState: "pristine",
          errorMessage: null,
        });
        return;
      }

      ctx.startSearch();
      ctx.setState({
        filteredResults: [],
        snippets: {},
        selectedIndex: undefined,
        canLoadMore: false,
        loadState:
          ctx.getInputs().contentEntitySetLoadState === "error"
            ? "error"
            : "success",
        loadMoreState: "pristine",
        annotationHydrationState:
          ctx.getInputs().contentEntitySetLoadState === "error"
            ? "idle"
            : "success",
        searchResultReferencesByContentEntityId: {},
        errorMessage: null,
      });
      return;
    }

    const snapshot = getScopedContentEntitySetCacheSnapshot(
      { ...ctx.deps, ...ctx.getInputs() },
      {
        contentTypes: ctx.getState().contentTypes,
        excludedContentTypes: ctx.getState().excludedContentTypes,
        selectedTagIds: ctx.getState().selectedTagIds,
        tagFilterMode: ctx.getState().tagFilterMode,
        startDate: ctx.getState().startDate,
        endDate: ctx.getState().endDate,
        sortBy: ctx.getState().sortBy,
      },
    );

    if (
      snapshot.entities.length === 0 &&
      !snapshot.hasAllEntities &&
      ctx.getState().filteredResults.length > 0
    ) {
      return;
    }

    loadScopedContentEntitySetFromCache({
      searchId: ctx.startSearch(),
      offset: 0,
      mode: "replace",
    });
  };

  return {
    loadScopedContentEntitySetFromCache,
    patchScopedContentEntitySetFromCache,
  };
}

export type SearchScopedContentSet = ReturnType<
  typeof createSearchScopedContentSet
>;
