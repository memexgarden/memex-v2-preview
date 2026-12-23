import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import {
  collectPositiveViewExpressionTagIds,
  type ViewListItem,
} from "@app/common/features/views/types";
import {
  type DashboardViewFilterOperator,
  getDashboardContentScopeSources,
} from "../search-container/filter-sidebar-model";
import { areSearchContentTypeFiltersDefault } from "../search-container/filter-scope-expression";
import {
  TAG_FILTER_MATCH_MODE_LABELS,
  getNextTagFilterMatchMode,
} from "../search-container/tag-filter-match-mode";
import {
  isLibraryResourceLoading,
  X_POST_SAVE_TYPE_FILTERS,
} from "./search-filter-sidebar-helpers";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";
import type { SearchFilterSidebarLogicState } from "./search-filter-sidebar-logic-state";
import { getXPostRefinementTagIds } from "./x-post-refinement-tag-ids";

const MAX_COLLAPSED_VIEW_COUNT = 10;
function formatFilterOperatorPillLabel(
  operators?: DashboardViewFilterOperator[],
): string | undefined {
  if (!operators?.length) {
    return undefined;
  }
  return [...new Set(operators)].join("/");
}
function isMineView(view: ViewListItem): boolean {
  return view.accessRole === "owner";
}

/** The values that the filter sidebar derives from its props, its state and the tags state, for its sections to read. */
export function deriveSearchFilterSidebarValues({
  props,
  state,
  tagEntities,
  foldersLoadState,
}: {
  props: SearchFilterSidebarContentProps;
  state: SearchFilterSidebarLogicState;
  tagEntities: Record<string, TagEntity>;
  foldersLoadState: TaskState | undefined;
}) {
  const { isViewsListExpanded, viewListScope } = state;
  const autoGridColumnCount = props.values.gridColumnCount;
  const displayedGridColumnCount = Math.min(
    props.values.gridMaxColumnCount ?? autoGridColumnCount,
    autoGridColumnCount,
  );
  /** "This page" search ignores the tag, view and Filters section filters, so they show as inactive; their values stay for the other scopes. */
  const isPageScope = props.values.selectedContentScope === "page";
  const isTimeRangeLocked =
    props.locks.isSharedStartDateLocked || props.locks.isSharedEndDateLocked;
  const viewAllowedContentTypes = [
    ...(props.values.viewContentTypes ?? []),
    ...(props.values.viewExcludedContentTypes ?? []),
  ];
  const allowedContentTypes = viewAllowedContentTypes.length
    ? viewAllowedContentTypes
    : props.locks.sharedContentTypeScope;
  const selectedViewHasContentTypeFilter =
    props.values.selectedViewId != null &&
    ((props.values.viewContentTypes?.length ?? 0) > 0 ||
      (props.values.viewExcludedContentTypes?.length ?? 0) > 0);
  const selectedViewHasTagFilter =
    props.values.selectedViewId != null &&
    ((props.values.viewTagEntities?.length ?? 0) > 0 ||
      props.values.selectedViewTagIds?.some(
        (tagId) => (props.values.tagEntitiesById ?? tagEntities)[tagId] != null,
      ) === true);
  const selectedViewSearchTerms = props.values.viewSearchTerms?.trim();
  const selectedViewHasSearchTerms =
    props.values.selectedViewId != null &&
    selectedViewSearchTerms != null &&
    selectedViewSearchTerms.length > 0;
  const selectedViewHasTimeRangeFilter =
    props.values.selectedViewId != null &&
    (props.values.viewTimeRange?.start != null ||
      props.values.viewTimeRange?.end != null);
  const contentTypeFilterOperatorLabel = selectedViewHasContentTypeFilter
    ? formatFilterOperatorPillLabel(
        props.values.viewFilterOperators?.contentTypes,
      )
    : undefined;
  const xPostRefinementTagIds = props.values.tagEntitiesById
    ? getXPostRefinementTagIds(props.values.tagEntitiesById)
    : state.cachedXPostRefinementTagIds;
  const xPostRefinementOptions = X_POST_SAVE_TYPE_FILTERS.flatMap(
    ({ type, label }) => {
      const id = xPostRefinementTagIds[type];
      return id != null
        ? [
            {
              id,
              label,
              selected: props.values.selectedTagIds.includes(id),
            },
          ]
        : [];
    },
  );
  const tagFilterOperatorLabel = selectedViewHasTagFilter
    ? formatFilterOperatorPillLabel(props.values.viewFilterOperators?.tags)
    : undefined;
  const tagFilterModeLabel =
    TAG_FILTER_MATCH_MODE_LABELS[props.values.tagFilterMode];
  const nextTagFilterModeLabel =
    TAG_FILTER_MATCH_MODE_LABELS[
      getNextTagFilterMatchMode(props.values.tagFilterMode)
    ];
  const timeRangeFilterOperatorLabel = selectedViewHasTimeRangeFilter
    ? formatFilterOperatorPillLabel(props.values.viewFilterOperators?.timeRange)
    : undefined;
  const browsableViews = props.values.availableViews;
  const hasViews = browsableViews.length > 0;
  const isViewsLoading = isLibraryResourceLoading(props.values.viewsLoadState);
  const isLibraryLoading = isLibraryResourceLoading(
    props.values.libraryLoadState ?? foldersLoadState,
  );
  const selectedViews = props.values.selectedViewId
    ? browsableViews.filter((view) => view.id === props.values.selectedViewId)
    : [];
  const mineViews = browsableViews.filter(isMineView);
  const sharedViews = browsableViews.filter((view) => !isMineView(view));
  const visibleViews = viewListScope === "mine" ? mineViews : sharedViews;
  const hasBrowsableViews = browsableViews.length > 0;
  const showViewOwnershipToggle =
    mineViews.length > 0 && sharedViews.length > 0;
  const effectiveVisibleViews =
    showViewOwnershipToggle || visibleViews.length > 0
      ? visibleViews
      : browsableViews;
  const shouldTruncateVisibleViews =
    effectiveVisibleViews.length > MAX_COLLAPSED_VIEW_COUNT;
  const displayedViews = isViewsListExpanded
    ? effectiveVisibleViews
    : effectiveVisibleViews.slice(0, MAX_COLLAPSED_VIEW_COUNT);
  const viewRowTagEntityById = new Map<string, TagEntity>();
  for (const view of [...displayedViews, ...selectedViews]) {
    for (const tagId of collectPositiveViewExpressionTagIds(
      view.scope.expression,
    )) {
      const tag = (props.values.tagEntitiesById ?? tagEntities)[tagId];
      if (tag != null) {
        viewRowTagEntityById.set(tagId, tag);
      }
    }
  }
  for (const tag of props.values.viewTagEntities ?? []) {
    viewRowTagEntityById.set(tag.id, tag);
  }
  const viewRowTagEntities = Array.from(viewRowTagEntityById.values());
  const contentScopeSourceIds = props.values.selectedViewId
    ? []
    : getDashboardContentScopeSources(props.values.selectedContentScope);
  const selectedLibrarySourceIds = contentScopeSourceIds.filter((source) => {
    if (source === "library" && props.values.selectedTagIds.length > 0) {
      return false;
    }
    return true;
  });
  const sourceSelectedTagIds =
    props.values.selectedViewId == null && !isPageScope
      ? props.values.selectedTagIds
      : [];
  const hasActiveContentTypeFilters = props.locks.isSharedSearchMode
    ? props.values.contentTypes.length > 0 ||
      props.values.excludedContentTypes.length > 0
    : !areSearchContentTypeFiltersDefault({
        contentTypes: props.values.contentTypes,
        excludedContentTypes: props.values.excludedContentTypes,
      });
  const hasNonDefaultLibraryFilterSelections =
    !isPageScope &&
    (props.values.selectedViewId != null ||
      props.values.selectedContentScope !== "library" ||
      props.values.selectedTagIds.length > 0 ||
      props.values.tagFilterMode !== "any" ||
      hasActiveContentTypeFilters ||
      props.values.selectedDomains.length > 0 ||
      props.values.startDate != null ||
      props.values.endDate != null ||
      props.values.relativeTimeRange !== "all-time");
  /**
   * Whether time, content type, domain, named entity, or tag filters
   * differ from their defaults outside page scope.
   */
  const hasFilterSectionSelections =
    !isPageScope &&
    (props.values.startDate != null ||
      props.values.endDate != null ||
      props.values.relativeTimeRange !== "all-time" ||
      hasActiveContentTypeFilters ||
      props.values.selectedDomains.length > 0 ||
      props.values.selectedNamedEntityIds.length > 0 ||
      props.values.selectedTagIds.length > 0 ||
      props.values.tagFilterMode !== "any");
  return {
    autoGridColumnCount,
    displayedGridColumnCount,
    isPageScope,
    isTimeRangeLocked,
    allowedContentTypes,
    selectedViewSearchTerms,
    selectedViewHasSearchTerms,
    contentTypeFilterOperatorLabel,
    xPostRefinementOptions,
    tagFilterOperatorLabel,
    tagFilterModeLabel,
    nextTagFilterModeLabel,
    timeRangeFilterOperatorLabel,
    hasViews,
    isViewsLoading,
    isLibraryLoading,
    selectedViews,
    hasBrowsableViews,
    showViewOwnershipToggle,
    shouldTruncateVisibleViews,
    displayedViews,
    viewRowTagEntities,
    selectedLibrarySourceIds,
    sourceSelectedTagIds,
    hasActiveContentTypeFilters,
    hasNonDefaultLibraryFilterSelections,
    hasFilterSectionSelections,
  };
}

export type SearchFilterSidebarDerivedValues = ReturnType<
  typeof deriveSearchFilterSidebarValues
>;
