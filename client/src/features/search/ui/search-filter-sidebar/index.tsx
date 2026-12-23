import type { ReactNode } from "react";
import { useRelativeTimeRangeOverlays } from "./use-relative-time-range-overlays";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import { Badge } from "@/features/core/ui/coss/badge";
import { MultiSelectContentTypePills } from "@/features/core/ui/components/supported-content-pills";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import {
  ContextSidebarShell,
  getContextSidebarSurface,
} from "@/features/core/ui/components/context-sidebar";
import { CONTEXT_SIDEBAR_WIDTH } from "@/features/core/ui/components/context-sidebar/types";
import { Tree } from "@/features/core/ui/project-registry/tree/tree";
import type {
  FilterSidebarGroupKey,
  FilterSectionKey,
} from "../search-container/filter-sidebar-model";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { ChevronDownIcon, ChevronUpIcon, MenuIcon } from "@/features/icons/ui";
import { SEARCH_RESULTS_GRID_MIN_COLUMNS } from "../search-container/logic";
import {
  renderClearButton,
  renderClearButtonCopy,
} from "./filter-clear-buttons";
import {
  FilterGroupContent,
  FilterGroupRow,
  FilterSectionBody,
  FilterSectionRow,
} from "./filter-fold-rows";
import { TagFilterModeAction } from "./filter-tag-mode-action";
import { DomainsFilterSectionBody } from "./filter-domains-section";
import { NamedEntitiesFilterSectionBody } from "./filter-named-entities-section";
import { TimeRangeFilterSectionBody } from "./filter-time-range-section";
import { renderLibrarySourcesGroup } from "./library-sources-group";
import { FiltersGroupRow } from "./filters-group-row";
import { deriveSearchFilterSidebarValues } from "./search-filter-sidebar-derived-values";
import { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type {
  SearchFilterSidebarContentProps,
  SearchFilterSidebarProps,
} from "./search-filter-sidebar-types";
import { TagsFilterSectionPicker } from "./tags-filter-section";

export const SEARCH_FILTER_SIDEBAR_WIDTH = CONTEXT_SIDEBAR_WIDTH;
export const SearchFilterSidebar = (props: SearchFilterSidebarProps) => {
  const isDashboard = props.displayContext === "dashboard";
  return (
    <ContextSidebarShell
      displayContext={props.displayContext}
      filterPosition={props.filterPosition}
      isOpen={props.isOpen}
      mode={isDashboard ? props.mode : undefined}
      isDockedInline={props.isDockedInline}
      isOverlaySelect={props.isOverlaySelect}
      overlaySelectCloseLabel="Close Filters"
      outsideClickLayerTestId="search-filter-sidebar-outside-click-layer"
      outsideClickIgnoreSelector="[data-search-filters-toggle='true'], [data-dashboard-mode-toggle='true']"
      onToggleOpen={props.actions.toggleOpen}
      onMouseLeave={props.actions.onMouseLeave}
    >
      <SearchFilterSidebarContent
        {...props}
        hasHeader={false}
        surface={getContextSidebarSurface({
          displayContext: props.displayContext,
          mode: isDashboard ? props.mode : undefined,
          isDockedInline: props.isDockedInline,
          isOverlaySelect: props.isOverlaySelect,
        })}
      />
    </ContextSidebarShell>
  );
};
const SearchFilterSidebarContent = (props: SearchFilterSidebarContentProps) => {
  const context = useUIContext();
  const tagsStore = context.globalLogic.plugins.tags;
  const tagsState = useLogicState(tagsStore);
  const logicInputs1: ConstructorParameters<
    typeof SearchFilterSidebarLogic
  >[0]["initialInputs"] = {
    props,
  };
  const { logic, state } = useLogic({
    LogicClass: SearchFilterSidebarLogic,
    deps: { storage: {}, services: {}, api: {}, tagsStore },
    inputs: logicInputs1,
  });
  // Destructured so the compiler does not type `logic` as a ref.
  const { setContentElement } = logic;
  const hasHeader = props.hasHeader ?? false;
  const derived = deriveSearchFilterSidebarValues({
    props,
    state,
    tagEntities: tagsState.tagEntities,
    foldersLoadState: tagsState.foldersLoadState,
  });
  const {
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
    hasActiveContentTypeFilters,
    hasFilterSectionSelections,
  } = derived;
  const renderFilterSection = (params: {
    group: FilterSidebarGroupKey;
    id: FilterSectionKey;
    title: ReactNode;
    filterTypeLabel?: string;
    filterTypeTooltip?: string;
    action?: ReactNode;
    /** Set while the section has an active filter: shows a permanent clear button at the end of the row. */
    onClear?: () => void | Promise<void>;
    children: ReactNode;
  }) => {
    // "This page" search applies only the view mode.
    if (isPageScope && params.id !== "viewMode") {
      return null;
    }
    return (
      <>
        <FilterSectionRow
          filterFolding={props.filterFolding}
          section={params.id}
          title={String(params.title)}
          trailingContent={
            params.filterTypeLabel || params.onClear ? (
              <span className="inline-flex items-center gap-1">
                {params.filterTypeLabel ? (
                  <Badge variant="secondary" title={params.filterTypeTooltip}>
                    {params.filterTypeLabel}
                  </Badge>
                ) : null}
                {params.onClear
                  ? renderClearButton(
                      `Clear ${String(params.title).toLowerCase()}`,
                      params.onClear,
                    )
                  : null}
              </span>
            ) : undefined
          }
          hoverActions={params.action}
          touchMode={props.touchMode}
          onToggle={(event) =>
            logic.handleSectionTitleClick(
              event.nativeEvent,
              params.group,
              params.id,
            )
          }
        />
        <FilterSectionBody
          filterFolding={props.filterFolding}
          section={params.id}
        >
          {params.children}
        </FilterSectionBody>
      </>
    );
  };
  const clearSelectedViews = () => props.actions.selectView(undefined);
  const libraryContext = {
    props,
    logic,
    state,
    derived,
    clearSelectedViews,
  };

  const { relativeRangeOverlay, unitSelectOverlay, openUnitSelectOverlay } =
    useRelativeTimeRangeOverlays({ logic, state });
  return (
    <div
      ref={setContentElement}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-x-clip",
        // Keep touch panning vertical in the mobile sheet.
        props.noTopPadding === true && "touch-pan-y",
      )}
    >
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col p-4",
          // The mobile sheet passes noTopPadding; it has no sidebar edge, so it needs less side padding.
          props.noTopPadding === true && "px-4 pt-4",
          undefined,
        )}
      >
        {renderLibrarySourcesGroup(libraryContext)}
        <Tree
          aria-label={"Filters"}
          data-sidebar-group={"filters"}
          className={cn(
            "-mx-2 mb-2",
            isPageScope && !props.showViewModeFilter && "hidden",
          )}
        >
          <FiltersGroupRow
            props={props}
            logic={logic}
            isPageScope={isPageScope}
            hasViews={hasViews}
            hasFilterSectionSelections={hasFilterSectionSelections}
          />
          <FilterGroupContent
            filterFolding={props.filterFolding}
            group={"filters"}
          >
            {props.showViewModeFilter &&
              renderFilterSection({
                group: "filters",
                id: "viewMode",
                title: "View Mode",
                children: (
                  <div className={cn("grid grid-cols-2 gap-2", undefined)}>
                    <Button
                      onClick={() => props.actions.setViewMode("list")}
                      variant={
                        props.values.viewMode === "list" ? "default" : "outline"
                      }
                      size={"sm"}
                      aria-pressed={props.values.viewMode === "list"}
                    >
                      <MenuIcon className="shrink-0" />
                      {"List"}
                    </Button>
                    <div
                      data-active={props.values.viewMode === "grid"}
                      className={cn(
                        "relative flex h-8 w-full min-w-0 items-center overflow-hidden",
                        undefined,
                      )}
                    >
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        type={"button"}
                        aria-label={"Decrease grid columns"}
                        title={"Decrease grid columns"}
                        disabled={
                          displayedGridColumnCount <=
                          SEARCH_RESULTS_GRID_MIN_COLUMNS
                        }
                        onClick={() =>
                          props.actions.setGridMaxColumnCount(
                            displayedGridColumnCount - 1,
                          )
                        }
                        className={cn(
                          "absolute top-0 z-1 h-full w-7",
                          "left-0",
                          undefined,
                        )}
                      >
                        <ChevronDownIcon className="shrink-0" />
                      </Button>
                      <Button
                        variant={
                          (props.values.viewMode === "grid") === true
                            ? "default"
                            : "ghost"
                        }
                        size="sm"
                        type={"button"}
                        aria-pressed={props.values.viewMode === "grid"}
                        aria-label={`Grid view, ${displayedGridColumnCount} columns`}
                        onClick={() => props.actions.setViewMode("grid")}
                        className={cn("h-full w-full gap-1 px-6", undefined)}
                      >
                        <span>{displayedGridColumnCount}</span>
                        <span className={cn("truncate", undefined)}>Grid</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        type={"button"}
                        aria-label={"Increase grid columns"}
                        title={"Increase grid columns"}
                        disabled={
                          displayedGridColumnCount >= autoGridColumnCount
                        }
                        onClick={() =>
                          props.actions.setGridMaxColumnCount(
                            Math.min(
                              displayedGridColumnCount + 1,
                              autoGridColumnCount,
                            ),
                          )
                        }
                        className={cn(
                          "absolute top-0 z-1 h-full w-7",
                          "right-0",
                          undefined,
                        )}
                      >
                        <ChevronUpIcon className="shrink-0" />
                      </Button>
                    </div>
                  </div>
                ),
              })}
            {selectedViewHasSearchTerms &&
              renderFilterSection({
                group: "filters",
                id: "searchTerms",
                title: "Search Terms",
                children: (
                  <div
                    className={cn(
                      "text-sm text-muted-foreground wrap-anywhere",
                      undefined,
                    )}
                  >
                    {selectedViewSearchTerms}
                  </div>
                ),
              })}
            {renderFilterSection({
              group: "filters",
              id: "timeRange",
              title: "Time Range",
              filterTypeLabel: timeRangeFilterOperatorLabel,
              filterTypeTooltip: "Selected view time filter",
              onClear:
                !isTimeRangeLocked &&
                (props.values.startDate != null ||
                  props.values.endDate != null ||
                  props.values.relativeTimeRange !== "all-time")
                  ? () => props.actions.clearFilterSection("timeRange")
                  : undefined,
              children: (
                <TimeRangeFilterSectionBody
                  values={props.values}
                  locks={props.locks}
                  actions={props.actions}
                  logic={logic}
                  state={state}
                  isTimeRangeLocked={isTimeRangeLocked}
                  relativeRangeOverlay={relativeRangeOverlay}
                  unitSelectOverlay={unitSelectOverlay}
                  openUnitSelectOverlay={openUnitSelectOverlay}
                />
              ),
            })}
            {renderFilterSection({
              group: "filters",
              id: "contentTypes",
              title: "Content Types",
              filterTypeLabel: contentTypeFilterOperatorLabel,
              onClear:
                !props.locks.isSharedSearchMode && hasActiveContentTypeFilters
                  ? () => props.actions.clearFilterSection("contentTypes")
                  : undefined,
              filterTypeTooltip: "Selected view content-type filter",
              children: (
                <MultiSelectContentTypePills
                  selectedContentTypes={props.values.contentTypes}
                  excludedContentTypes={props.values.excludedContentTypes}
                  disabled={props.locks.isSharedContentTypesLocked}
                  allowedContentTypes={allowedContentTypes}
                  columnCount={2}
                  onToggleContentType={props.actions.toggleContentType}
                  xPostRefinements={
                    props.locks.isSharedTagsLocked
                      ? undefined
                      : {
                          options: xPostRefinementOptions,
                          onToggle: props.actions.toggleXPostSaveTypeTag,
                        }
                  }
                />
              ),
            })}
            {renderFilterSection({
              group: "filters",
              id: "domains",
              title: "Domains",
              onClear:
                props.values.selectedDomains.length > 0
                  ? () => props.actions.clearFilterSection("domains")
                  : undefined,
              children: (
                <DomainsFilterSectionBody
                  values={props.values}
                  touchMode={props.touchMode}
                  imageResolverBgModules={props.imageResolverBgModules}
                  logic={logic}
                  highlightedDomain={state.highlightedDomain}
                  runtimeConfig={context.services.runtimeConfig}
                />
              ),
            })}
            {props.canUseNamedEntityIndexing !== false &&
              renderFilterSection({
                group: "filters",
                id: "namedEntities",
                title: "Associated Named Entities",
                onClear:
                  props.values.selectedNamedEntityIds.length > 0
                    ? () => props.actions.clearFilterSection("namedEntities")
                    : undefined,
                children: (
                  <NamedEntitiesFilterSectionBody
                    values={props.values}
                    actions={props.actions}
                    touchMode={props.touchMode}
                    logic={logic}
                    highlightedNamedEntityId={state.highlightedNamedEntityId}
                  />
                ),
              })}
            {renderFilterSection({
              group: "filters",
              id: "tags",
              title: "Tags",
              filterTypeLabel: tagFilterOperatorLabel,
              onClear:
                !props.locks.isSharedTagsLocked &&
                props.values.selectedTagIds.length > 0
                  ? () => props.actions.clearFilterSection("tags")
                  : undefined,
              filterTypeTooltip: "Selected view tag filter",
              action: (
                // The buttons are the row's hover actions, whether the section is folded or not; they do not follow the list's fold.
                <TagFilterModeAction
                  values={props.values}
                  locks={props.locks}
                  actions={props.actions}
                  tagFilterModeLabel={tagFilterModeLabel}
                  nextTagFilterModeLabel={nextTagFilterModeLabel}
                />
              ),
              children: (
                <TagsFilterSectionPicker
                  filterFolding={props.filterFolding}
                  isOpen={props.isOpen}
                  touchMode={props.touchMode}
                  surface={props.surface ?? "sidebar"}
                  isSharedTagsLocked={props.locks.isSharedTagsLocked}
                  readOnly={props.locks.isSharedSearchMode}
                  libraryResources={props.values.libraryResources}
                  tagEntities={props.values.tagEntitiesById}
                  selectedTagIds={props.values.selectedTagIds}
                  addTagToSearchResult={props.actions.addTagToSearchResult}
                  onSelectTag={logic.toggleTagIdWithoutSidebarScrollReset}
                />
              ),
            })}
          </FilterGroupContent>
        </Tree>
      </div>
    </div>
  );
};

export default SearchFilterSidebarContent;
