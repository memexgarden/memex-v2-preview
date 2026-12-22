import type { CSSProperties, ReactNode } from "react";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { Empty } from "@/features/core/ui/coss/empty";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { Skeleton } from "@/features/core/ui/coss/skeleton";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import { ResourcePickerList } from "@/features/core/ui/components/resource-picker";
import type { ViewListItem } from "@app/common/features/views/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { TagPickerFavoriteAddPanel } from "./tag-picker-favorite-add-panel";
import type { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicState } from "./tag-picker-logic-types";
import type { TagPickerProps } from "./tag-picker-props";

const TAG_PICKER_LOADING_SKELETON_ROWS = [
  { title: "62%" },
  { title: "48%" },
  { title: "56%" },
  { title: "68%" },
  { title: "52%" },
  { title: "61%" },
  { title: "44%" },
  { title: "57%" },
  { title: "62%" },
  { title: "48%" },
];

// The list's rows, in the sidebar's scroll or in the picker's own scroll area.
export function TagPickerListContent({
  pickerProps,
  state,
  logic,
  tagListStyle,
  isAutoTagging,
  hasAutoTaggingFailure,
  inlineFavoriteAddMode,
  favoriteAddViews,
  isTouchMode,
  shouldShowListModeToggle,
  displayedViews,
  renderViewRow,
  tagLoadError,
  displayedNodeCount,
  isSearchingServerTags,
  canCreate,
  isReadOnly,
  isTagOnlyPicker,
  resourcePickerRows,
  resolveResourcePickerRow,
  shouldUseTouchRowInteractions,
  shouldUseHoverInteractions,
  imageResolverBgModules,
  isPaginatedTagList,
}: {
  pickerProps: TagPickerProps;
  state: TagPickerLogicState;
  logic: TagPickerLogic;
  tagListStyle: CSSProperties;
  isAutoTagging: boolean | undefined;
  hasAutoTaggingFailure: boolean | undefined;
  inlineFavoriteAddMode: TagPickerLogicState["favoriteAddMode"];
  favoriteAddViews: ViewListItem[];
  isTouchMode: boolean;
  shouldShowListModeToggle: boolean;
  displayedViews: ViewListItem[];
  renderViewRow: (view: ViewListItem, index: number) => ReactNode;
  tagLoadError: string | null;
  displayedNodeCount: number;
  isSearchingServerTags: boolean;
  canCreate: boolean;
  isReadOnly: boolean;
  isTagOnlyPicker: boolean;
  resourcePickerRows: ResourcePickerRow[];
  resolveResourcePickerRow: (row: ResourcePickerRow) => ResourcePickerRow;
  shouldUseTouchRowInteractions: boolean;
  shouldUseHoverInteractions: boolean;
  imageResolverBgModules: ExtUIContextType["bgModules"];
  isPaginatedTagList: boolean;
}) {
  const { setLoadMoreSentinelElement } = logic;
  const loadingSkeleton = (
    <div
      aria-label={"Loading tags and folders"}
      data-testid={"tag-picker-loading-skeleton"}
      data-feature-part={"TagPickerLoadingSkeleton"}
      className={cn("flex flex-col gap-1 py-1 px-0", undefined)}
    >
      {TAG_PICKER_LOADING_SKELETON_ROWS.map((row, index) => (
        <Skeleton key={index} data-testid={"tag-picker-loading-skeleton-row"} />
      ))}
    </div>
  );

  return (
    <div
      style={tagListStyle}
      className={cn(
        "pt-1",
        pickerProps.noPopout ? "px-3 pb-6" : "pb-0",
        pickerProps.fullscreen && "px-4",
        pickerProps.edgeToEdgeList === true && "px-0 pb-0",
      )}
    >
      {isAutoTagging ? (
        <Alert
          role={"status"}
          aria-live={"polite"}
          data-feature-part={"TagPickerProcessingStatus"}
          className={cn("flex items-center", undefined)}
        >
          <Spinner className="size-4" role="status" aria-label="Loading" />
          <span>Auto-tagging this page…</span>
        </Alert>
      ) : hasAutoTaggingFailure ? (
        <Alert
          role={"alert"}
          data-feature-part={"TagPickerProcessingStatus"}
          className={cn("flex items-center", undefined)}
        >
          Auto-tagging failed for this page
        </Alert>
      ) : null}
      {inlineFavoriteAddMode === "view" ? (
        <TagPickerFavoriteAddPanel
          mode={inlineFavoriteAddMode}
          favoriteAddViews={favoriteAddViews}
          isTouchMode={isTouchMode}
          logic={logic}
        />
      ) : !shouldShowListModeToggle && state.pickerMode === "views" ? (
        state.viewLoadState === "running" ||
        state.viewLoadState === "pristine" ? (
          loadingSkeleton
        ) : (
          <>
            {displayedViews.length === 0 && <Empty>No views found</Empty>}
            {displayedViews.map(renderViewRow)}
          </>
        )
      ) : state.loadState === "running" || state.loadState === "pristine" ? (
        loadingSkeleton
      ) : (
        <>
          {tagLoadError != null ? (
            <Alert
              variant="error"
              data-feature-part="TagPickerLoadError"
              className="mb-2"
            >
              <AlertDescription>{tagLoadError}</AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={logic.retryServerTagLoad}
                >
                  Retry
                </Button>
              </AlertAction>
            </Alert>
          ) : null}
          {displayedNodeCount === 0 &&
            isSearchingServerTags &&
            tagLoadError == null && (
              <div className="flex justify-center py-2">
                <Spinner role="status" aria-label="Loading tags" />
              </div>
            )}
          {displayedNodeCount === 0 &&
            (!canCreate || isReadOnly) &&
            !isSearchingServerTags &&
            tagLoadError == null && <Empty>No tags found</Empty>}
          {resourcePickerRows.length > 0 ? (
            <ResourcePickerList
              rows={resourcePickerRows}
              resolveRow={resolveResourcePickerRow}
              variant={pickerProps.listVariant}
              mode={
                pickerProps.contentIds?.length
                  ? "content-add"
                  : pickerProps.displayContext === "searchFilters"
                    ? "filter"
                    : isReadOnly
                      ? "readonly"
                      : "favorite-add"
              }
              filterRows={false}
              touchMode={shouldUseTouchRowInteractions}
              imageResolverBgModules={imageResolverBgModules}
              internalReorderEnabled={!isReadOnly && !isTagOnlyPicker}
              searchResultDropEnabled={!isReadOnly}
              folderMemberDropEnabled={!isReadOnly && !isTagOnlyPicker}
              onToggleRowExpansion={logic.toggleResourcePickerRowExpansion}
              onAddFolderChild={logic.addFolderRowChild}
              onReorderHandlePointerDown={logic.startMobileReorder}
              onMenuAction={logic.runResourcePickerRowMenuAction}
              openMenuRowId={state.rowMenuRowId}
              onMenuOpen={(row, target) => logic.openRowMenu(row.rowId, target)}
              onSelectRow={logic.selectResourcePickerRow}
              onRowMouseEnter={(row) =>
                shouldUseHoverInteractions
                  ? logic.setFocusedRowId(row.rowId)
                  : undefined
              }
              onRowMouseLeave={(row) => logic.leaveRow(row.rowId)}
              onRowDragStart={logic.startRowDrag}
              onRowDragOver={logic.dragOverRow}
              onRowDragLeave={logic.dragLeaveRow}
              onRowDrop={logic.dropOnRow}
              onRowDragEnd={logic.endRowDrag}
            />
          ) : null}
          {isSearchingServerTags && displayedNodeCount > 0 ? (
            <div className="flex justify-center py-1">
              <Spinner role="status" aria-label="Loading tags" />
            </div>
          ) : isPaginatedTagList && state.serverTagsHasMore ? (
            <div
              ref={setLoadMoreSentinelElement}
              aria-hidden={state.isLoadingMoreServerTags ? undefined : "true"}
              className={
                state.isLoadingMoreServerTags
                  ? "flex justify-center py-1"
                  : "h-px w-full"
              }
            >
              {state.isLoadingMoreServerTags ? (
                <Spinner role="status" aria-label="Loading more tags" />
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
