import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import { SearchResultsPaneSlot } from "./search-results-pane-slot";
import { SearchSelectionOverlays } from "./search-selection-controls";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import { UrlImportLiveRegion } from "./url-import-live-region";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchDragSelection } from "./use-search-drag-selection";
import type { useSearchResultsListModel } from "./use-search-results-list-model";
import type { useSearchResultsScrollReset } from "./use-search-results-scroll-reset";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { RotateCwIcon } from "@/features/icons";
import { isNativeAppShell } from "@/features/ui-environment/device-info";
import type { CSSProperties } from "react";

type SearchResultsRegionProps = { props: SearchComponentInnerProps } & Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  | "state"
  | "selectionController"
  | "multiSelectActionButtonElement"
  | "logic"
  | "mobilePullRefreshIndicatorRef"
  | "savingContentEntityIds"
  | "aiSearchSetup"
  | "resultsQuery"
  | "loadMoreSentinelRef"
  | "scrollContainerRef"
  | "innerViewLogic"
  | "navigationScrollRequest"
> &
  Pick<
    ReturnType<typeof getDashboardLayoutFlags>,
    | "isSharedSearchMode"
    | "dashboardViewType"
    | "isMobilePhoneDashboard"
    | "shouldPadMobileDashboardResultsForFooter"
    | "currentUserId"
    | "searchResultDateFormat"
    | "sharedAssetUserId"
    | "isOverlaySelect"
    | "dashboardCardViewType"
    | "isPhoneDashboardPreview"
    | "isMobileOverlaySelect"
  > &
  Pick<
    ReturnType<typeof useSearchResultsScrollReset>,
    "handleSearchResultsScroll"
  > &
  Pick<
    ReturnType<typeof useSearchDragSelection>,
    "handleDragSelectionMouseDown"
  > &
  Pick<
    ReturnType<typeof useSearchResultsListModel>,
    | "mobilePullRefreshLogic"
    | "resultsViewMode"
    | "allResults"
    | "gridLayout"
    | "actualNumColumns"
    | "currentContentEntityId"
    | "resultsListSelection"
  > &
  Pick<
    ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
    | "resultsPaneLoadState"
    | "twitterClaimDashboardNotice"
    | "previewTwitterProfile"
    | "shouldShowInitialEmptyState"
  > &
  Pick<ReturnType<typeof getDashboardSearchBarLayout>, "resultCardActions"> & {
    setSearchResultsScrollContainerElement: (
      element: HTMLDivElement | null,
    ) => void;
  };
export const SearchResultsRegion = ({
  props,
  state,
  selectionController,
  multiSelectActionButtonElement,
  logic,
  mobilePullRefreshIndicatorRef,
  savingContentEntityIds,
  aiSearchSetup,
  resultsQuery,
  loadMoreSentinelRef,
  scrollContainerRef,
  innerViewLogic,
  navigationScrollRequest,
  isSharedSearchMode,
  dashboardViewType,
  isMobilePhoneDashboard,
  shouldPadMobileDashboardResultsForFooter,
  currentUserId,
  searchResultDateFormat,
  sharedAssetUserId,
  isOverlaySelect,
  dashboardCardViewType,
  isPhoneDashboardPreview,
  isMobileOverlaySelect,
  handleSearchResultsScroll,
  handleDragSelectionMouseDown,
  mobilePullRefreshLogic,
  resultsViewMode,
  allResults,
  gridLayout,
  actualNumColumns,
  currentContentEntityId,
  resultsListSelection,
  resultsPaneLoadState,
  twitterClaimDashboardNotice,
  previewTwitterProfile,
  shouldShowInitialEmptyState,
  resultCardActions,
  setSearchResultsScrollContainerElement,
}: SearchResultsRegionProps) => {
  return (
    <>
      {(state.isMultiSelectActionMenuOpen ||
        state.isMultiSelectTagPickerOpen) && (
        <SearchSelectionOverlays
          selectionController={selectionController}
          isSharedSearchMode={isSharedSearchMode}
          isMultiSelectActionMenuOpen={state.isMultiSelectActionMenuOpen}
          isMultiSelectTagPickerOpen={state.isMultiSelectTagPickerOpen}
          dashboardViewType={dashboardViewType}
          multiSelectActionBtnRef={multiSelectActionButtonElement}
          shadowRoot={props.shadowRoot}
          onCloseActionMenu={() => logic.setMultiSelectActionMenuOpen(false)}
          onOpenTagPicker={() => logic.setMultiSelectTagPickerOpen(true)}
          onCloseTagPicker={() => logic.setMultiSelectTagPickerOpen(false)}
          onToggleSelectionView={() => void logic.toggleSelectionView()}
          onCopySelectedItems={() => {
            void logic.copySelectedResults();
          }}
          onAddSelectedToAi={() => {
            void logic.addSelectedToAi();
          }}
          onDeleteSelectedEntities={() => {
            void logic.deleteSelectedEntities();
          }}
          onClearSelection={() => void logic.confirmClearSelection()}
          onAddTag={(tag) => {
            void logic.addTagsToSelectedEntities(tag.id, tag.name);
          }}
        />
      )}

      {isMobilePhoneDashboard && (
        <div
          ref={mobilePullRefreshIndicatorRef}
          aria-hidden={"true"}
          data-testid={"mobile-pull-refresh-indicator"}
          className={cn(
            "absolute",
            "inset-x-0",
            "top-(--memex-search-results-top-offset,10px)",
            "z-5",
            "flex",
            "justify-center",
            "pointer-events-none",
            "opacity-0",
            "invisible",
            undefined,
          )}
        >
          <div
            className={cn(
              "flex",
              "items-center",
              "gap-1.5",
              "h-10.5",
              undefined,
            )}
          >
            <RotateCwIcon size="20px" className="shrink-0" />
            <span className="text-xs text-muted-foreground">Refresh</span>
          </div>
        </div>
      )}

      <div
        role="presentation"
        ref={setSearchResultsScrollContainerElement}
        onScroll={handleSearchResultsScroll}
        onMouseDown={handleDragSelectionMouseDown}
        onTouchStartCapture={mobilePullRefreshLogic.handleTouchStart}
        onTouchMoveCapture={mobilePullRefreshLogic.handleTouchMove}
        onTouchEndCapture={mobilePullRefreshLogic.finish}
        onTouchCancelCapture={mobilePullRefreshLogic.finish}
        data-testid={"search-results-scroll-container"}
        data-pad-for-mobile-dashboard-footer={
          shouldPadMobileDashboardResultsForFooter ? "true" : undefined
        }
        className={cn(
          "flex",
          "flex-col",
          "min-h-0 min-w-0",
          props.disableResultsScroll
            ? "flex-none h-auto overflow-visible"
            : "flex-1 h-0 overflow-y-auto overflow-x-hidden",
          "overscroll-y-contain",
          "gap-3.5",
          "w-full",
          "box-border",
          undefined,
        )}
        style={
          {
            "--scroll-container-pb":
              "" +
              (props.isDashboardToolbarAtBottom
                ? "var(--memex-search-results-bottom-offset, 72px)"
                : shouldPadMobileDashboardResultsForFooter
                  ? isNativeAppShell()
                    ? "calc(72px + var(--memex-native-safe-area-inset-bottom, 0px))"
                    : "calc(72px + env(safe-area-inset-bottom, 0px))"
                  : "0px") +
              "",
          } as CSSProperties
        }
      >
        {/* TopBarContainer intentionally disabled for manual removal check. */}

        <div
          data-testid={"search-results-inner-container"}
          className={cn(
            "w-full",
            "box-border",
            "mt-(--memex-search-results-top-offset,2px)",
            "mb-(--scroll-container-pb)",
            resultsViewMode === "list" &&
              !(props.displayContext === "dashboard") &&
              cn("self-center", "max-w-xl"),
            undefined,
          )}
        >
          <UrlImportLiveRegion announcement={state.urlImportAnnouncement} />
          <SearchResultsPaneSlot
            props={props}
            logic={logic}
            savingContentEntityIds={savingContentEntityIds}
            state={state}
            currentUserId={currentUserId}
            searchResultDateFormat={searchResultDateFormat}
            selectionController={selectionController}
            allResults={allResults}
            resultsViewMode={resultsViewMode}
            gridLayout={gridLayout}
            actualNumColumns={actualNumColumns}
            sharedAssetUserId={sharedAssetUserId}
            isOverlaySelect={isOverlaySelect}
            isSharedSearchMode={isSharedSearchMode}
            dashboardCardViewType={dashboardCardViewType}
            currentContentEntityId={currentContentEntityId}
            isMobilePhoneDashboard={isMobilePhoneDashboard}
            isPhoneDashboardPreview={isPhoneDashboardPreview}
            isMobileOverlaySelect={isMobileOverlaySelect}
            resultsPaneLoadState={resultsPaneLoadState}
            aiSearchSetup={aiSearchSetup}
            resultsQuery={resultsQuery}
            resultsListSelection={resultsListSelection}
            twitterClaimDashboardNotice={twitterClaimDashboardNotice}
            previewTwitterProfile={previewTwitterProfile}
            loadMoreSentinelRef={loadMoreSentinelRef}
            resultCardActions={resultCardActions}
            shouldShowInitialEmptyState={shouldShowInitialEmptyState}
            scrollContainerRef={scrollContainerRef}
            innerViewLogic={innerViewLogic}
            navigationScrollRequest={navigationScrollRequest}
          />
        </div>
      </div>
    </>
  );
};
