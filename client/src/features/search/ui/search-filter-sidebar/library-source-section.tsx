import type { ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { ResourceRow } from "@/features/core/ui/components/resource-row";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import type { IconSource } from "@/features/icons/types";
import {
  EyeIcon,
  LibraryIcon,
  PlusIcon,
  SearchIcon,
} from "@/features/icons/ui";
import { ResourcePickerList } from "@/features/core/ui/components/resource-picker";
import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import {
  getViewRowElementId,
  getViewsMatchingQuery,
} from "@/features/core/ui/components/view-options-list";
import type {
  DashboardLibrarySource,
  FilterSectionKey,
} from "../search-container/filter-sidebar-model";
import {
  FilterSectionPanel,
  FilterSectionToggleIcon,
} from "./filter-fold-rows";
import {
  renderClearButton,
  renderClearButtonCopy,
} from "./filter-clear-buttons";
import { RowSearchField } from "./row-search-field";
import type { SearchFilterSidebarDerivedValues } from "./search-filter-sidebar-derived-values";
import type { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type { SearchFilterSidebarLogicState } from "./search-filter-sidebar-logic-state";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";

/** What the My Library and Views source rows read from the sidebar. */
export interface LibrarySourceRenderContext {
  props: SearchFilterSidebarContentProps;
  logic: SearchFilterSidebarLogic;
  state: SearchFilterSidebarLogicState;
  derived: SearchFilterSidebarDerivedValues;
  clearSelectedViews: () => void | Promise<void>;
}

function getLibrarySourceIcon(source: DashboardLibrarySource): IconSource {
  if (source === "library") {
    return LibraryIcon;
  }
  return EyeIcon;
}

const renderLibrarySourceRowActions = (
  ctx: LibrarySourceRenderContext,
  source: DashboardLibrarySource,
): ReactNode => {
  const { props, logic, state, derived, clearSelectedViews } = ctx;
  const { isFavouritesSearchOpen, isViewsSearchOpen } = state;
  const {
    hasBrowsableViews,
    isViewsLoading,
    hasNonDefaultLibraryFilterSelections,
  } = derived;
  const renderSearchButton = (label: string, open: () => void) => (
    <LazyTooltip render={<span className="inline-flex" />} content={label}>
      <Button
        onClick={(event) => {
          event.stopPropagation();
          open();
        }}
        variant={"ghost"}
        size={"icon-xs"}
        aria-label={label}
      >
        <SearchIcon />
      </Button>
    </LazyTooltip>
  );
  if (source === "views") {
    return (
      <>
        {(hasBrowsableViews || isViewsLoading) && !isViewsSearchOpen
          ? renderSearchButton("Search views", logic.openViewsSearch)
          : null}
        {props.actions.saveAsView ? (
          <LazyTooltip
            render={<span className="inline-flex" />}
            content={"Add view"}
          >
            <Button
              onPointerEnter={props.actions.preloadViewsEditor}
              onFocus={props.actions.preloadViewsEditor}
              onClick={(event) => {
                event.stopPropagation();
                props.actions.saveAsView?.();
              }}
              variant={"ghost"}
              size={"icon-xs"}
              aria-label={"Add view"}
            >
              <PlusIcon className="shrink-0" />
            </Button>
          </LazyTooltip>
        ) : null}
        {props.values.selectedViewId != null
          ? renderClearButton("Clear selected Views", clearSelectedViews)
          : null}
      </>
    );
  }
  if (source === "library") {
    return (
      <>
        {!isFavouritesSearchOpen
          ? renderSearchButton("Search favourites", logic.openFavouritesSearch)
          : null}
        {!props.locks.isSharedSearchMode ? (
          <LazyTooltip
            render={<span className="inline-flex" />}
            content={"Add favourite"}
          >
            <Button
              onClick={logic.openFavouritesAddMenu}
              variant={"ghost"}
              size={"icon-xs"}
              aria-label={"Add favourite"}
            >
              <PlusIcon className="shrink-0" />
            </Button>
          </LazyTooltip>
        ) : null}
        {hasNonDefaultLibraryFilterSelections
          ? renderClearButton(
              "Clear selected library filters",
              props.actions.clearFilterSelections,
            )
          : null}
      </>
    );
  }
  return null;
};

export const renderLibrarySourceSection = (
  ctx: LibrarySourceRenderContext,
  params: {
    source: DashboardLibrarySource;
    sectionId: FilterSectionKey;
    title: string;
    /** The section's data is loading: a spinner replaces the icon and the fold toggle, and the section's content is not shown. */
    isLoading: boolean;
    children: ReactNode;
  },
) => {
  const { props, logic, state, derived, clearSelectedViews } = ctx;
  const {
    favouritesQuery,
    isFavouritesAddPinned,
    isFavouritesSearchOpen,
    isViewsSearchOpen,
    viewsQuery,
  } = state;
  const {
    selectedLibrarySourceIds,
    hasNonDefaultLibraryFilterSelections,
    displayedViews,
    viewRowTagEntities,
  } = derived;
  const isSelected = selectedLibrarySourceIds.includes(params.source);
  const row: ResourcePickerRow = {
    id: params.source,
    rowId: `library-source-${params.source}`,
    type: "content-scope",
    size: "xl",
    title: params.title,
    active: isSelected,
    dataAttributes: {
      "aria-selected": isSelected ? "true" : "false",
      "data-library-source-row": params.source,
      "data-library-source-has-leading-alternative": "true",
      "aria-busy": params.isLoading ? "true" : undefined,
    },
    leadingControl: params.isLoading ? (
      <span
        className={cn(
          "relative flex size-7 shrink-0 items-center justify-center sm:size-6",
          undefined,
        )}
      >
        <Spinner className="size-4" />
      </span>
    ) : (
      <span
        className={cn(
          "relative flex size-7 shrink-0 items-center justify-center sm:size-6",
          undefined,
        )}
      >
        <span
          aria-hidden={"true"}
          className={cn(
            "pointer-events-none absolute inset-0 inline-flex items-center justify-center pointer-fine:group-hover:invisible [[data-library-source-has-leading-alternative=true][data-resource-row-touch-actions-visible=true]_&]:invisible",
            undefined,
          )}
        >
          <SourceIcon icon={getLibrarySourceIcon(params.source)} />
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          type={"button"}
          aria-label={`Toggle ${params.title}`}
          title={`Toggle ${params.title}`}
          onClick={(event) => {
            event.stopPropagation();
            logic.handleSectionTitleClick(event, "library", params.sectionId);
          }}
          className={cn(
            "relative z-1 invisible pointer-events-none pointer-fine:group-hover:visible pointer-fine:group-hover:pointer-events-auto [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:visible [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:pointer-events-auto",
            undefined,
          )}
        >
          <FilterSectionToggleIcon
            filterFolding={props.filterFolding}
            section={params.sectionId}
          />
        </Button>
      </span>
    ),
    hoverActions: renderLibrarySourceRowActions(ctx, params.source),
  };
  const isSearchOpen =
    params.source === "library" ? isFavouritesSearchOpen : isViewsSearchOpen;
  const isAddPinned = params.source === "library" && isFavouritesAddPinned;
  row.addChildActive = isSearchOpen || isAddPinned;
  // While the row's clear button applies, it stays visible: a copy in the trailing slot shows while the row is not hovered. Touch rows (the only ones with long-press actions) and pinned actions already show the hover actions.
  const clearAction =
    params.source === "library"
      ? hasNonDefaultLibraryFilterSelections
        ? props.actions.clearFilterSelections
        : null
      : props.values.selectedViewId != null
        ? clearSelectedViews
        : null;
  if (clearAction != null && props.touchMode !== true && !row.addChildActive) {
    row.hideTrailingOnHover = true;
    row.trailingContent = renderClearButtonCopy(clearAction);
  }
  if (isSearchOpen) {
    const isLibrary = params.source === "library";
    row.customContent = (
      <ResourceRow
        itemType={"content-scope"}
        size={"xl"}
        role="treeitem"
        tabIndex={0}
        aria-selected={isSelected}
        active={isSelected}
        touchMode={props.touchMode === true}
        title={
          <RowSearchField
            value={isLibrary ? favouritesQuery : viewsQuery}
            ariaLabel={isLibrary ? "Search favourites" : "Search views"}
            placeholder={isLibrary ? "Search favourites" : "Search Views"}
            inputRef={
              isLibrary
                ? logic.setFavouritesSearchElement
                : logic.setViewsSearchElement
            }
            onChange={
              isLibrary ? logic.setFavouritesQuery : logic.setViewsQuery
            }
            onClear={
              isLibrary ? logic.clearFavouritesQuery : logic.clearViewsQuery
            }
            onBlur={
              isLibrary
                ? logic.handleFavouritesSearchBlur
                : logic.handleViewsSearchBlur
            }
            onKeyDown={
              isLibrary
                ? logic.handleFavouritesSearchKeyDown
                : (event) =>
                    logic.handleViewsSearchKeyDown(
                      event,
                      getViewsMatchingQuery(
                        displayedViews,
                        viewsQuery,
                        viewRowTagEntities,
                      ),
                    )
            }
            activeDescendantId={
              !isLibrary && state.highlightedViewId != null
                ? getViewRowElementId(
                    logic.rowElementIdPrefix,
                    state.highlightedViewId,
                  )
                : undefined
            }
          />
        }
        leadingControl={row.leadingControl}
        hoverActions={row.hoverActions}
        forceHoverActionsVisible
        data-resource-picker-row-id={row.rowId}
        data-resource-picker-row-type={row.type}
        {...row.dataAttributes}
        onClick={(event) => {
          event.stopPropagation();
          logic.selectLibrarySourceRow(
            event,
            params.source,
            params.sectionId,
            isSelected,
          );
        }}
      />
    );
  }
  return (
    <div
      data-section-id={params.sectionId}
      className={cn("-mx-2 mb-2 flex flex-col", undefined)}
    >
      {/* The header's text is not selectable, except while its search field is open. */}
      <div className={isSearchOpen ? undefined : "select-none"}>
        <ResourcePickerList
          rows={[row]}
          mode="filter"
          ariaLabel={params.title}
          filterRows={false}
          touchMode={props.touchMode}
          imageResolverBgModules={props.imageResolverBgModules}
          onSelectRow={(_, event) =>
            logic.selectLibrarySourceRow(
              event,
              params.source,
              params.sectionId,
              isSelected,
            )
          }
        />
      </div>
      {/* Not mounted while loading: a panel that mounts folded keeps its content's height until its first close transition, which showed the loading content as a gap. */}
      {params.isLoading ? null : (
        <FilterSectionPanel
          filterFolding={props.filterFolding}
          section={params.sectionId}
        >
          <div className={cn("pb-3", undefined)}>{params.children}</div>
        </FilterSectionPanel>
      )}
    </div>
  );
};
