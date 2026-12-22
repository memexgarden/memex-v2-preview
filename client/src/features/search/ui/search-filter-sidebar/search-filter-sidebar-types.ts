import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type {
  ContentType,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { NamedEntityFilterOption } from "@app/common/features/named-entities/types";
import type { LibraryResourceSnapshot } from "@app/common/features/library-resources/types";
import type { ViewListItem } from "@app/common/features/views/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { ContextSidebarSurface } from "@/features/core/ui/components/context-sidebar/types";
import type { DashboardFilterSidebarMode } from "../search-container/search-logic-types";
import type {
  DashboardContentScope,
  DashboardLibrarySource,
  DashboardViewFilterOperator,
  FilterSidebarGroupKey,
  FilterSectionKey,
  SearchFilterRelativeTimeRange,
} from "../search-container/filter-sidebar-model";
import type { SearchFilterFoldingState } from "../search-container/search-filter-folding-plugin";
import type { TagFilterMatchMode } from "../search-container/tag-filter-match-mode";

export type ResolvedDashboardFilterSidebarMode =
  "locked" | "overlay" | DashboardFilterSidebarMode | "fullscreen";

export type SearchFilterFoldingStore =
  LogicStateStore<SearchFilterFoldingState>;

export interface SearchFilterSidebarProps {
  displayContext?: "overlay-select" | "dashboard" | "sidebar";
  filterPosition?: "left" | "right";
  imageResolverBgModules?: ExtUIContextType["bgModules"];
  isOpen: boolean;
  mode?: ResolvedDashboardFilterSidebarMode;
  isDockedInline: boolean;
  isOverlaySelect: boolean;
  touchMode?: boolean;
  showViewModeFilter: boolean;
  dateTimePickerMode: "custom" | "native";
  canShareViews?: boolean;
  canUseNamedEntityIndexing?: boolean;
  filterFolding: SearchFilterFoldingStore;
  values: {
    startDate?: number;
    endDate?: number;
    relativeTimeRange: SearchFilterRelativeTimeRange;
    contentTypes: ContentType[];
    excludedContentTypes: ContentType[];
    selectedTagIds: string[];
    selectedNamedEntityIds: string[];
    selectedDomains: string[];
    domainQuery: string;
    domainOptions: string[];
    domainHasMore: boolean;
    isLoadingDomains: boolean;
    namedEntityQuery: string;
    namedEntityOptions: NamedEntityFilterOption[];
    namedEntityHasMore: boolean;
    isLoadingMoreNamedEntities: boolean;
    loadMoreNamedEntityFiltersError?: string | null;
    tagFilterMode: TagFilterMatchMode;
    viewMode: "list" | "grid";
    gridMaxColumnCount: number | null;
    gridColumnCount: number;
    availableViews: ViewListItem[];
    selectedViewId?: string;
    selectedContentScope: DashboardContentScope;
    viewsLoadState?: TaskState;
    /** Load state of the library's tags and folders, which My Library lists. */
    libraryLoadState?: TaskState;
    libraryResources?: LibraryResourceSnapshot;
    tagEntitiesById?: Record<string, TagEntity>;
    viewTagEntities?: TagEntity[];
    selectedViewTagIds?: string[];
    viewContentTypes?: ContentType[];
    viewExcludedContentTypes?: ContentType[];
    viewSearchTerms?: string;
    viewTimeRange?: {
      start?: number;
      end?: number;
    };
    viewFilterOperators?: {
      contentTypes: DashboardViewFilterOperator[];
      tags: DashboardViewFilterOperator[];
      timeRange: DashboardViewFilterOperator[];
    };
    viewTimeRangeErrorMessage: string | null;
  };
  locks: {
    isSharedSearchMode: boolean;
    isSharedStartDateLocked: boolean;
    isSharedEndDateLocked: boolean;
    isSharedContentTypesLocked: boolean;
    isSharedTagsLocked: boolean;
    sharedContentTypeScope?: ContentType[];
  };
  actions: {
    toggleOpen: () => void;
    onMouseLeave?: () => void;
    toggleCollapsedGroup: (group: FilterSidebarGroupKey) => void;
    toggleCollapsedSection: (section: FilterSectionKey) => void;
    toggleCollapsedSections: (sections: readonly FilterSectionKey[]) => void;
    setStartDate: (value?: number) => void | Promise<void>;
    setEndDate: (value?: number) => void | Promise<void>;
    setRelativeTimeRange: (
      range: SearchFilterRelativeTimeRange,
    ) => void | Promise<void>;
    toggleContentType: (type: ContentType) => void | Promise<void>;
    toggleTagId: (tagId: string) => void | Promise<void>;
    toggleXPostSaveTypeTag: (tagId: string) => void | Promise<void>;
    setNamedEntityQuery: (query: string) => void;
    setDomainQuery: (query: string) => void;
    toggleDomain: (domain: string) => void | Promise<void>;
    loadMoreDomains: () => void | Promise<void>;
    toggleNamedEntityId: (namedEntityId: string) => void | Promise<void>;
    loadMoreNamedEntities: () => void | Promise<void>;
    cycleTagFilterMode: () => void | Promise<void>;
    addTagToSearchResult?: (
      contentId: string,
      tagId: string,
      tagName: string,
    ) => void | Promise<void>;
    addTagsToSearchResult?: (
      contentId: string,
      tagIds: string[],
    ) => void | Promise<void>;
    setViewMode: (viewMode: "list" | "grid") => void;
    setGridMaxColumnCount: (gridMaxColumnCount: number) => void;
    selectView: (viewId?: string) => void | Promise<void>;
    selectContentScope: (
      scope: DashboardContentScope,
      options?: {
        resetTagFilters?: boolean;
      },
    ) => void | Promise<void>;
    selectLibrarySource?: (
      source: DashboardLibrarySource,
      options?: {
        additive?: boolean;
      },
    ) => void | Promise<void>;
    clearFilterSelections: () => void | Promise<void>;
    /** Resets the Filters section's filters; keeps the selected view and the library source. */
    clearFilterSectionSelections: () => void | Promise<void>;
    /** Resets one filter section to its default. */
    clearFilterSection: (
      section: Extract<
        FilterSectionKey,
        "timeRange" | "contentTypes" | "domains" | "namedEntities" | "tags"
      >,
    ) => void | Promise<void>;
    shareView?: (view: ViewListItem) => void;
    addViewToAIChat?: (view: ViewListItem) => void;
    editView?: (view: ViewListItem) => void;
    saveAsView?: () => void;
    preloadViewsEditor?: () => void;
  };
}
export type SearchFilterSidebarContentProps = Omit<
  SearchFilterSidebarProps,
  | "displayContext"
  | "filterPosition"
  | "mode"
  | "isDockedInline"
  | "isOverlaySelect"
> & {
  hasHeader?: boolean;
  noTopPadding?: boolean;
  /** The background behind the content, which the sticky tag search field repeats. Defaults to the sidebar's. */
  surface?: ContextSidebarSurface;
};
