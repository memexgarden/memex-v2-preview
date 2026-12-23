import type { SearchFilterSidebarProps } from "../search-filter-sidebar/search-filter-sidebar-types";
import { getVisibleDomainFilterOptions } from "./filter-sidebar-model";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getSearchFilterAndShareFlags } from "./search-filter-and-share-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchResultsListModel } from "./use-search-results-list-model";

type GetSearchFilterSidebarModelInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof getDashboardLayoutFlags>,
  | "controlledFilterSidebarState"
  | "isMobilePhoneDashboard"
  | "effectiveIsFiltersOpen"
  | "isDashboard"
  | "effectiveFilterSidebarMode"
  | "shouldDockFiltersInline"
  | "isOverlaySelect"
  | "isTouchDevice"
  | "isSharedSearchMode"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    | "shouldHideSearchChrome"
    | "shouldUseCustomInPageDateTimePicker"
    | "logic"
    | "state"
    | "effectiveAvailableViews"
    | "filterSelectionLogic"
  > &
  Pick<ReturnType<typeof useSearchResultsListModel>, "autoGridLayout"> &
  Pick<
    ReturnType<typeof getSearchFilterAndShareFlags>,
    "sharedContentTypeScope"
  >;
export const getSearchFilterSidebarModel = ({
  props,
  controlledFilterSidebarState,
  isMobilePhoneDashboard,
  effectiveIsFiltersOpen,
  isDashboard,
  effectiveFilterSidebarMode,
  shouldDockFiltersInline,
  isOverlaySelect,
  isTouchDevice,
  isSharedSearchMode,
  shouldHideSearchChrome,
  shouldUseCustomInPageDateTimePicker,
  logic,
  state,
  effectiveAvailableViews,
  filterSelectionLogic,
  autoGridLayout,
  sharedContentTypeScope,
}: GetSearchFilterSidebarModelInputs) => {
  "use memo";
  const externalFilterSidebarHost = props.externalFilterSidebarHost;
  const usesControlledFilterSidebar = controlledFilterSidebarState != null;
  const shouldRenderFilterSidebarAsMobileBottomSheet =
    !shouldHideSearchChrome &&
    (isMobilePhoneDashboard || props.isDashboardToolbarAtBottom === true) &&
    effectiveIsFiltersOpen;
  const shouldRenderFilterSidebarExternally =
    usesControlledFilterSidebar &&
    externalFilterSidebarHost != null &&
    !shouldRenderFilterSidebarAsMobileBottomSheet;
  const searchFilterSidebarProps: SearchFilterSidebarProps = {
    displayContext: props.displayContext,
    filterPosition: props.filterPosition,
    imageResolverBgModules: props.bgModules,
    isOpen: effectiveIsFiltersOpen,
    mode: isDashboard ? effectiveFilterSidebarMode : undefined,
    isDockedInline: shouldDockFiltersInline,
    isOverlaySelect,
    touchMode: isTouchDevice,
    showViewModeFilter: !isDashboard,
    dateTimePickerMode: shouldUseCustomInPageDateTimePicker
      ? "custom"
      : "native",
    canShareViews: props.canShareViews,
    canUseNamedEntityIndexing: props.canUseNamedEntityIndexing,
    filterFolding: logic.plugins.filterFolding,
    values: {
      startDate: state.startDate,
      endDate: state.endDate,
      relativeTimeRange: state.relativeTimeRange,
      contentTypes: state.contentTypes,
      excludedContentTypes: state.excludedContentTypes,
      selectedTagIds: state.selectedTagIds,
      selectedNamedEntityIds: state.selectedNamedEntityIds,
      selectedDomains: state.selectedDomains,
      domainQuery: state.domainFilterQuery,
      domainOptions: getVisibleDomainFilterOptions(
        state.selectedDomains,
        state.domainFilterOptions,
      ),
      domainHasMore: state.domainFilterHasMore,
      isLoadingDomains:
        state.domainFiltersLoadState === "pristine" ||
        state.domainFiltersLoadState === "running",
      namedEntityQuery: state.namedEntityFilterQuery,
      namedEntityOptions: state.namedEntityFilterOptions,
      namedEntityHasMore: state.namedEntityFilterHasMore,
      isLoadingMoreNamedEntities:
        state.loadMoreNamedEntityFiltersState === "running",
      loadMoreNamedEntityFiltersError: state.loadMoreNamedEntityFiltersError,
      tagFilterMode: state.tagFilterMode,
      viewMode: state.viewMode,
      gridMaxColumnCount: state.gridMaxColumnCount,
      gridColumnCount: autoGridLayout.columnCount,
      availableViews: effectiveAvailableViews,
      selectedViewId: state.selectedViewId,
      selectedContentScope: state.selectedContentScope,
      viewsLoadState: props.globalViewsLoadState,
      selectedViewTagIds: state.selectedViewScope?.tagIds,
      viewContentTypes: state.selectedViewScope?.contentTypes,
      viewExcludedContentTypes: state.selectedViewScope?.excludedContentTypes,
      viewSearchTerms: state.selectedViewScope?.query,
      viewTimeRange: state.selectedViewScope?.timeRange,
      viewFilterOperators: state.selectedViewScope
        ? {
            contentTypes: state.selectedViewScope.filterOperators.contentTypes,
            tags: state.selectedViewScope.filterOperators.tagIds,
            timeRange: state.selectedViewScope.filterOperators.timeRange,
          }
        : undefined,
      viewTimeRangeErrorMessage: state.viewTimeRangeErrorMessage,
    },
    locks: {
      isSharedSearchMode,
      isSharedStartDateLocked: state.isSharedStartDateLocked,
      isSharedEndDateLocked: state.isSharedEndDateLocked,
      isSharedContentTypesLocked: state.isSharedContentTypesLocked,
      isSharedTagsLocked: state.isSharedTagsLocked,
      sharedContentTypeScope,
    },
    actions: {
      toggleOpen:
        controlledFilterSidebarState?.onToggleOpen ?? logic.toggleFilters,
      onMouseLeave: controlledFilterSidebarState?.onMouseLeave,
      toggleCollapsedGroup: logic.toggleCollapsedFilterGroup,
      toggleCollapsedSection: logic.toggleCollapsedFilterSection,
      toggleCollapsedSections: logic.toggleCollapsedFilterSections,
      setStartDate: logic.setStartDate,
      setEndDate: logic.setEndDate,
      setRelativeTimeRange: logic.setRelativeTimeRange,
      toggleContentType: logic.toggleContentType,
      toggleTagId: logic.toggleTagId,
      toggleXPostSaveTypeTag: logic.toggleXPostSaveTypeTag,
      setNamedEntityQuery: logic.setNamedEntityFilterQuery,
      setDomainQuery: logic.setDomainFilterQuery,
      toggleDomain: logic.toggleDomainFilter,
      loadMoreDomains: logic.loadMoreDomainFilters,
      toggleNamedEntityId: logic.toggleNamedEntityId,
      loadMoreNamedEntities: logic.loadMoreNamedEntityFilters,
      cycleTagFilterMode: logic.cycleTagFilterMode,
      addTagToSearchResult: logic.addTag,
      addTagsToSearchResult: logic.addTags,
      setViewMode: logic.setViewMode,
      setGridMaxColumnCount: logic.setGridMaxColumnCount,
      selectView: logic.selectDashboardView,
      selectContentScope: logic.selectDashboardContentScope,
      selectLibrarySource: filterSelectionLogic.selectLibrarySource,
      clearFilterSelections: logic.clearFilterSelections,
      clearFilterSectionSelections: logic.clearFilterSectionSelections,
      clearFilterSection: logic.clearFilterSection,
      shareView: props.onOpenViewsEditor
        ? (view) =>
            props.onOpenViewsEditor?.({
              viewAction: {
                id: Date.now(),
                type: "share",
                viewId: view.id,
              },
            })
        : undefined,
      addViewToAIChat: props.onAddViewToAIChat,
      editView: props.onOpenViewsEditor
        ? (view) =>
            props.onOpenViewsEditor?.({
              viewAction: {
                id: Date.now(),
                type: "edit",
                viewId: view.id,
              },
            })
        : undefined,
      saveAsView: filterSelectionLogic.saveFilterAsView,
      preloadViewsEditor: props.onOpenViewsEditor
        ? filterSelectionLogic.preloadViewsEditor
        : undefined,
    },
  };
  return {
    shouldRenderFilterSidebarAsMobileBottomSheet,
    searchFilterSidebarProps,
    usesControlledFilterSidebar,
    shouldRenderFilterSidebarExternally,
    externalFilterSidebarHost,
  };
};
