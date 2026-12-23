import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchFilterUpdates } from "./search-filter-updates";
import type { SearchPostInitialLoads } from "./search-post-initial-loads";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import {
  getInitialSharedSearchState,
  getSharedScopeDefinition,
} from "../../utils/search-shared-definition";
import { DEFAULT_SEARCH_RELEVANCE_THRESHOLD } from "@/features/search/utils/stream-search-request";
import { getDefaultDashboardExcludedContentTypes } from "../../utils/search-initial-filter-state";
import {
  DEFAULT_TAG_FILTER_MATCH_MODE,
  getNextTagFilterMatchMode,
} from "./tag-filter-match-mode";
import type { FilterSectionKey } from "./filter-sidebar-model";
import type { ContentType } from "@app/common/features/page-interactions/types";
import type { DashboardFilterSidebarMode } from "./search-logic-types";

/** What the filter actions read and change in the SearchLogic. */
export interface SearchFilterActionsContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getState" | "setState"
> {
  readonly runtime: Pick<SearchLogicRuntime, "pendingTimeRangeSearchTimeout">;
  readonly filterUpdates: () => Pick<
    SearchFilterUpdates,
    "applySearchFilterUpdates" | "notifyFiltersOpenChange"
  >;
  readonly postInitial: () => Pick<
    SearchPostInitialLoads,
    "releaseDeferredFilterSidebarData"
  >;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    "persistDashboardFilterSidebarState"
  >;
}

/** Clears and toggles filters and opens, closes and switches the filter sidebar. */
export function createSearchFilterActions(ctx: SearchFilterActionsContext) {
  const clearFilterSelections = async () => {
    if (ctx.runtime.pendingTimeRangeSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingTimeRangeSearchTimeout);
      ctx.runtime.pendingTimeRangeSearchTimeout = null;
    }

    const sharedState = getInitialSharedSearchState({
      ...ctx.deps,
      ...ctx.getInputs(),
    });

    await ctx.filterUpdates().applySearchFilterUpdates(
      {
        selectedIndex: undefined,
        relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
        startDate: sharedState?.startDate,
        endDate: sharedState?.endDate,
        relativeTimeRange: "all-time",
        contentTypes: sharedState?.contentTypes ?? [],
        excludedContentTypes: sharedState
          ? []
          : getDefaultDashboardExcludedContentTypes(),
        selectedTagIds: sharedState?.selectedTagIds ?? [],
        selectedDomains: [],
        tagFilterMode:
          sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
        selectedViewId: undefined,
        selectedContentScope: "library",
        selectedViewScope: undefined,
        viewTimeRangeErrorMessage: null,
      },
      { resetSelectionView: true },
    );
  };

  /** Resets the filters that the sidebar's Filters section shows; the selected view and the library source stay. */
  const clearFilterSectionSelections = async () => {
    if (ctx.runtime.pendingTimeRangeSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingTimeRangeSearchTimeout);
      ctx.runtime.pendingTimeRangeSearchTimeout = null;
    }

    const sharedState = getInitialSharedSearchState({
      ...ctx.deps,
      ...ctx.getInputs(),
    });

    await ctx.filterUpdates().applySearchFilterUpdates({
      selectedIndex: undefined,
      startDate: sharedState?.startDate,
      endDate: sharedState?.endDate,
      relativeTimeRange: "all-time",
      contentTypes: sharedState?.contentTypes ?? [],
      excludedContentTypes: sharedState
        ? []
        : getDefaultDashboardExcludedContentTypes(),
      selectedDomains: [],
      selectedNamedEntityIds: [],
      selectedTagIds: sharedState?.selectedTagIds ?? [],
      tagFilterMode:
        sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
      viewTimeRangeErrorMessage: null,
    });
  };

  /** Resets one filter section of the sidebar to its default; the other sections, the selected view and the library source stay. */
  const clearFilterSection = async (
    section: Extract<
      FilterSectionKey,
      "timeRange" | "contentTypes" | "domains" | "namedEntities" | "tags"
    >,
  ) => {
    const sharedState = getInitialSharedSearchState({
      ...ctx.deps,
      ...ctx.getInputs(),
    });

    switch (section) {
      case "timeRange":
        if (ctx.runtime.pendingTimeRangeSearchTimeout != null) {
          clearTimeout(ctx.runtime.pendingTimeRangeSearchTimeout);
          ctx.runtime.pendingTimeRangeSearchTimeout = null;
        }
        await ctx.filterUpdates().applySearchFilterUpdates({
          selectedIndex: undefined,
          startDate: sharedState?.startDate,
          endDate: sharedState?.endDate,
          relativeTimeRange: "all-time",
          viewTimeRangeErrorMessage: null,
        });
        return;
      case "contentTypes":
        await ctx.filterUpdates().applySearchFilterUpdates({
          selectedIndex: undefined,
          contentTypes: sharedState?.contentTypes ?? [],
          excludedContentTypes: sharedState
            ? []
            : getDefaultDashboardExcludedContentTypes(),
        });
        return;
      case "domains":
        await ctx.filterUpdates().applySearchFilterUpdates({
          selectedIndex: undefined,
          selectedDomains: [],
        });
        return;
      case "namedEntities":
        await ctx.filterUpdates().applySearchFilterUpdates({
          selectedIndex: undefined,
          selectedNamedEntityIds: [],
        });
        return;
      case "tags":
        if (ctx.getState().isSharedTagsLocked) {
          return;
        }
        await ctx.filterUpdates().applySearchFilterUpdates({
          selectedIndex: undefined,
          selectedTagIds: sharedState?.selectedTagIds ?? [],
          tagFilterMode:
            sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
        });
        return;
    }
  };

  const toggleContentType = async (contentType: ContentType) => {
    const sharedContentTypes = getSharedScopeDefinition({
      ...ctx.deps,
      ...ctx.getInputs(),
    })?.contentTypes;
    const viewContentTypes = ctx.getState().selectedViewScope?.contentTypes;
    const viewExcludedContentTypes =
      ctx.getState().selectedViewScope?.excludedContentTypes;
    if (
      sharedContentTypes?.length &&
      !sharedContentTypes.includes(contentType)
    ) {
      return;
    }
    if (
      (viewContentTypes?.length || viewExcludedContentTypes?.length) &&
      !viewContentTypes?.includes(contentType) &&
      !viewExcludedContentTypes?.includes(contentType)
    ) {
      return;
    }

    const contentTypes = [...ctx.getState().contentTypes];
    const excludedContentTypes = [...ctx.getState().excludedContentTypes];
    const includedIndex = contentTypes.indexOf(contentType);
    const excludedIndex = excludedContentTypes.indexOf(contentType);
    if (includedIndex === -1 && excludedIndex === -1) {
      contentTypes.push(contentType);
    } else if (includedIndex !== -1) {
      contentTypes.splice(includedIndex, 1);
      excludedContentTypes.push(contentType);
    } else {
      excludedContentTypes.splice(excludedIndex, 1);
    }
    await ctx.filterUpdates().applySearchFilterUpdates({
      contentTypes,
      excludedContentTypes,
    });
  };

  const toggleTagId = async (tagId: string) => {
    if (ctx.getState().isSharedTagsLocked) {
      return;
    }

    const selectedTagIds = [...ctx.getState().selectedTagIds];
    const index = selectedTagIds.indexOf(tagId);
    if (index === -1) {
      selectedTagIds.push(tagId);
    } else {
      selectedTagIds.splice(index, 1);
    }
    await ctx.filterUpdates().applySearchFilterUpdates({
      selectedTagIds,
      selectedContentScope: "library",
      selectedViewId: undefined,
      selectedViewScope: undefined,
      viewTimeRangeErrorMessage: null,
    });
  };

  /** Toggles an X interaction tag (like, bookmark, retweet) as a refinement of the X post content type, which it also includes. */
  const toggleXPostSaveTypeTag = async (tagId: string) => {
    if (ctx.getState().isSharedTagsLocked) {
      return;
    }

    if (ctx.getState().selectedTagIds.includes(tagId)) {
      await toggleTagId(tagId);
      return;
    }

    await ctx.filterUpdates().applySearchFilterUpdates({
      selectedTagIds: [...ctx.getState().selectedTagIds, tagId],
      contentTypes: ctx.getState().contentTypes.includes("twitter")
        ? ctx.getState().contentTypes
        : [...ctx.getState().contentTypes, "twitter"],
      excludedContentTypes: ctx
        .getState()
        .excludedContentTypes.filter((type) => type !== "twitter"),
      selectedContentScope: "library",
      selectedViewId: undefined,
      selectedViewScope: undefined,
      viewTimeRangeErrorMessage: null,
    });
  };

  const cycleTagFilterMode = async () => {
    if (ctx.getState().isSharedTagsLocked) {
      return;
    }

    await ctx.filterUpdates().applySearchFilterUpdates({
      tagFilterMode: getNextTagFilterMatchMode(ctx.getState().tagFilterMode),
    });
  };

  const addTagFilterAndOpenSidebar = async (tagId: string) => {
    if (ctx.getState().isSharedTagsLocked) {
      return;
    }

    const selectedTagIds = [...ctx.getState().selectedTagIds];
    if (!selectedTagIds.includes(tagId)) {
      selectedTagIds.push(tagId);
    }
    const wasFiltersOpen = ctx.getState().isFiltersOpen;
    ctx.postInitial().releaseDeferredFilterSidebarData();
    await ctx.filterUpdates().applySearchFilterUpdates(
      {
        selectedTagIds,
        isFiltersOpen: true,
      },
      {
        beforeSearch: async () => {
          if (
            !wasFiltersOpen &&
            ctx.getInputs().displayContext !== "dashboard"
          ) {
            await ctx.deps.bgModules.settings.setLocalSetting(
              "isSearchFiltersOpen",
              true,
            );
          }
        },
      },
    );
  };

  const toggleFilters = () => {
    const nextIsOpen = !ctx.getState().isFiltersOpen;
    ctx.filterUpdates().notifyFiltersOpenChange(nextIsOpen);
    ctx.setState({
      isFiltersOpen: nextIsOpen,
    });
    if (nextIsOpen) {
      ctx.postInitial().releaseDeferredFilterSidebarData();
    }
    if (ctx.getInputs().displayContext === "dashboard") {
      ctx.persist().persistDashboardFilterSidebarState();
    } else {
      ctx.deps.bgModules.settings.setLocalSetting(
        "isSearchFiltersOpen",
        nextIsOpen,
      );
    }
  };

  const openFilters = () => {
    if (ctx.getState().isFiltersOpen) {
      return;
    }

    ctx.filterUpdates().notifyFiltersOpenChange(true);
    ctx.setState({
      isFiltersOpen: true,
    });
    ctx.postInitial().releaseDeferredFilterSidebarData();
    if (ctx.getInputs().displayContext === "dashboard") {
      ctx.persist().persistDashboardFilterSidebarState();
    } else {
      ctx.deps.bgModules.settings.setLocalSetting("isSearchFiltersOpen", true);
    }
  };

  const setDashboardFilterSidebarMode = (mode: DashboardFilterSidebarMode) => {
    if (
      ctx.getInputs().displayContext !== "dashboard" ||
      ctx.getState().dashboardFilterSidebarMode === mode
    ) {
      return;
    }

    ctx.setState({
      dashboardFilterSidebarMode: mode,
    });
    ctx.persist().persistDashboardFilterSidebarState();
  };

  const toggleDashboardFilterSidebarMode = () => {
    setDashboardFilterSidebarMode(
      ctx.getState().dashboardFilterSidebarMode === "overlay"
        ? "locked"
        : "overlay",
    );
  };

  return {
    clearFilterSelections,
    clearFilterSectionSelections,
    clearFilterSection,
    toggleContentType,
    toggleTagId,
    toggleXPostSaveTypeTag,
    cycleTagFilterMode,
    addTagFilterAndOpenSidebar,
    toggleFilters,
    openFilters,
    setDashboardFilterSidebarMode,
    toggleDashboardFilterSidebarMode,
  };
}

export type SearchFilterActions = ReturnType<typeof createSearchFilterActions>;
