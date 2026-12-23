import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/features/core/ui/coss/segmented-control";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { SmileIcon, UsersIcon } from "@/features/icons/ui";
import { TagPicker } from "@/features/core/live/ui/ui-capabilities";
import { ViewOptionsList } from "@/features/core/ui/components/view-options-list";
import type { SearchFilterSidebarDerivedValues } from "./search-filter-sidebar-derived-values";
import type { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type { SearchFilterSidebarLogicState } from "./search-filter-sidebar-logic-state";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";

/** The body of the My Library section: the favourites tag list. */
export const LibraryFavouritesSourceBody = ({
  props,
  logic,
  favouritesQuery,
  sourceSelectedTagIds,
}: {
  props: SearchFilterSidebarContentProps;
  logic: SearchFilterSidebarLogic;
  favouritesQuery: string;
  sourceSelectedTagIds: string[];
}) => (
  <>
    <div
      className={cn(
        props.locks.isSharedTagsLocked && "pointer-events-none select-none",
        undefined,
      )}
    >
      <TagPicker
        displayContext="searchFilters"
        noPopout
        hideSearchField
        edgeToEdgeList
        scrollsWithContainer
        listVariant="filterSidebar"
        query={favouritesQuery}
        onQueryChange={logic.setFavouritesQuery}
        onSearchHandleChange={logic.setTagPickerHandle}
        onFavoriteAddPinnedChange={logic.setFavouritesAddPinned}
        onEscape={logic.escapeFavouritesSearch}
        readOnly={props.locks.isSharedSearchMode}
        libraryResources={props.values.libraryResources}
        selectedTagIds={sourceSelectedTagIds}
        selectedViewId={props.values.selectedViewId}
        selectCreatedTags={false}
        onSelect={(tag) => logic.toggleTagIdWithoutSidebarScrollReset(tag.id)}
        onSelectViewId={(viewId) => props.actions.selectView(viewId)}
        onAddViewToAIChat={props.actions.addViewToAIChat}
        onEditView={props.actions.editView}
        onDropSearchResultOnTags={(drop) =>
          props.actions.addTagsToSearchResult?.(drop.contentId, drop.tagIds)
        }
        onDropSearchResultOnTag={(drop) =>
          props.actions.addTagToSearchResult?.(
            drop.contentId,
            drop.tagId,
            drop.tagName,
          )
        }
        favoriteAddViews={props.values.availableViews}
        imageResolverBgModules={props.imageResolverBgModules}
      />
    </div>
  </>
);

/** The body of the Views section: the view list with its ownership toggle and its show more button. */
export const LibraryViewsSourceBody = ({
  props,
  logic,
  state,
  derived,
}: {
  props: SearchFilterSidebarContentProps;
  logic: SearchFilterSidebarLogic;
  state: SearchFilterSidebarLogicState;
  derived: SearchFilterSidebarDerivedValues;
}) => {
  const {
    areSelectedViewsExpanded,
    isViewsListExpanded,
    viewListScope,
    viewsQuery,
  } = state;
  const {
    displayedViews,
    selectedViews,
    viewRowTagEntities,
    sourceSelectedTagIds,
    showViewOwnershipToggle,
    isViewsLoading,
    shouldTruncateVisibleViews,
  } = derived;
  return (
    <div className={cn("flex flex-col gap-2 pt-1", undefined)}>
      <div className={cn("flex flex-col gap-1", undefined)}>
        <ViewOptionsList
          context="filterSidebar"
          views={displayedViews}
          showSearch={false}
          query={viewsQuery}
          onQueryChange={logic.setViewsQuery}
          selectedViewId={props.values.selectedViewId}
          includeAllContentOption={false}
          imageResolverBgModules={props.imageResolverBgModules}
          touchMode={props.touchMode}
          selectedViews={selectedViews}
          showSelectedViewsDisclosure={false}
          tagEntities={viewRowTagEntities}
          selectedTagIds={sourceSelectedTagIds}
          rowElementIdPrefix={logic.rowElementIdPrefix}
          highlightedViewId={state.highlightedViewId}
          onSelectTagId={logic.toggleTagIdWithoutSidebarScrollReset}
          selectedViewsExpanded={areSelectedViewsExpanded}
          onToggleSelectedViewsExpanded={logic.toggleSelectedViewsExpanded}
          onClearSelectedViews={() => props.actions.selectView(undefined)}
          contentScopeFooter={
            showViewOwnershipToggle ? (
              <SegmentedControl
                aria-label={"View ownership filter"}
                className={undefined}
              >
                {[
                  {
                    value: "mine" as const,
                    label: "Mine",
                    ariaLabel: "Show my views",
                    icon: SmileIcon,
                  },
                  {
                    value: "shared" as const,
                    label: "Others",
                    ariaLabel: "Show views shared with me",
                    icon: UsersIcon,
                  },
                ].map((option) => (
                  <SegmentedControlItem
                    key={option.value}
                    data-checked={
                      option.value === viewListScope ? "" : undefined
                    }
                    aria-pressed={option.value === viewListScope}
                    aria-label={option.ariaLabel ?? option.label}
                    disabled={false}
                    onClick={() => logic.selectViewListScope(option.value)}
                  >
                    {option.icon && <SourceIcon icon={option.icon} />}
                    {option.label}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            ) : null
          }
          showEmptyMessage={!isViewsLoading}
          emptyMessage="No items found"
          emptyStateVariant="centered"
          onSelectView={props.actions.selectView}
          onSelectContentScope={props.actions.selectContentScope}
          onDropSearchResultOnView={(drop) =>
            props.actions.addTagsToSearchResult?.(drop.contentId, drop.tagIds)
          }
          onDropSearchResultOnTag={(drop) =>
            props.actions.addTagToSearchResult?.(
              drop.contentId,
              drop.tagId,
              drop.tagName,
            )
          }
          canShareViews={props.canShareViews}
          onCreateView={props.actions.saveAsView}
          onShareView={props.actions.shareView}
          onAddViewToAIChat={props.actions.addViewToAIChat}
          onEditView={props.actions.editView}
        />
        {shouldTruncateVisibleViews ? (
          <Button
            variant="ghost"
            size="sm"
            type={"button"}
            onClick={logic.toggleViewsListExpanded}
            className={cn("w-max self-start", undefined)}
          >
            {isViewsListExpanded ? "Show less" : "Show more"}
          </Button>
        ) : null}
      </div>
    </div>
  );
};
