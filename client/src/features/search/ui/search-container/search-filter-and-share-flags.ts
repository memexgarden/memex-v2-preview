import { areSearchContentTypeFiltersDefault } from "./filter-scope-expression";
import { DEFAULT_SEARCH_RELEVANCE_THRESHOLD } from "./logic";
import { getSearchCurrentSharedDefinition } from "../../utils/search-shared-definition";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import { isSearchingCurrentPage } from "./search-placeholder";
import { hasSharedSearchFilterRefinements } from "./shared-search-refinements";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";

type GetSearchFilterAndShareFlagsInputs = {
  props: SearchComponentInnerProps;
} & Pick<ReturnType<typeof getDashboardLayoutFlags>, "isSharedSearchMode"> &
  Pick<ReturnType<typeof useSearchComponentInnerCore>, "state">;
export const getSearchFilterAndShareFlags = ({
  props,
  isSharedSearchMode,
  state,
}: GetSearchFilterAndShareFlagsInputs) => {
  "use memo";
  const hasActiveContentTypeFilters = isSharedSearchMode
    ? state.contentTypes.length > 0 || state.excludedContentTypes.length > 0
    : !areSearchContentTypeFiltersDefault({
        contentTypes: state.contentTypes,
        excludedContentTypes: state.excludedContentTypes,
      });
  const canSearchCurrentPage = Boolean(props.pageScopeContentEntityId?.trim());
  const isPageScopeSelected = isSearchingCurrentPage({
    pageScopeContentEntityId: props.pageScopeContentEntityId,
    selectedContentScope: state.selectedContentScope,
  });
  const hasActiveSearchFilters =
    state.query.trim().length > 0 ||
    state.startDate != null ||
    state.endDate != null ||
    hasActiveContentTypeFilters ||
    state.selectedTagIds.length > 0 ||
    state.tagFilterMode !== "any" ||
    state.relevanceThreshold !== DEFAULT_SEARCH_RELEVANCE_THRESHOLD;
  const hasShareableSearchDefinition =
    hasActiveSearchFilters || state.sortBy != null;
  const currentSharedDefinition = getSearchCurrentSharedDefinition(state);
  const sharedBaseDefinition = props.sharedSearchScope?.definition;
  const hasSharedSearchRefinementFilters =
    isSharedSearchMode && sharedBaseDefinition != null
      ? hasSharedSearchFilterRefinements({
          current: currentSharedDefinition,
          sharedBase: sharedBaseDefinition,
        })
      : false;
  const canShareCurrentSearch = hasShareableSearchDefinition;
  const hasEquivalentPublicSharedLink = state.sharedLinks.some(
    (link) =>
      JSON.stringify(link.definition) ===
      JSON.stringify(currentSharedDefinition),
  );
  // "This page" search ignores the dates, content types and tags, so they do not count.
  const shouldEnableClearFilters = isSharedSearchMode
    ? hasSharedSearchRefinementFilters
    : isPageScopeSelected
      ? state.query.trim().length > 0 ||
        state.relevanceThreshold !== DEFAULT_SEARCH_RELEVANCE_THRESHOLD
      : hasActiveSearchFilters ||
        // A shared link cannot hold these two filters.
        state.selectedDomains.length > 0 ||
        state.selectedNamedEntityIds.length > 0;
  const sharedContentTypeScope = sharedBaseDefinition?.contentTypes;
  return {
    isPageScopeSelected,
    hasActiveContentTypeFilters,
    sharedContentTypeScope,
    canSearchCurrentPage,
    shouldEnableClearFilters,
    currentSharedDefinition,
    canShareCurrentSearch,
    hasEquivalentPublicSharedLink,
  };
};
