import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import type { SearchComponentInnerProps } from "./search-component-props";
import { DASHBOARD_SEARCH_COMPOSER_MOBILE_CLEARANCE_PX } from "./search-container-constants";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getSearchFilterSidebarModel } from "./search-filter-sidebar-props";
import { SearchInlineNotesView } from "./search-inline-notes-view";
import { SearchResultsRegion } from "./search-results-region";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchDragSelection } from "./use-search-drag-selection";
import type { useSearchResultsListModel } from "./use-search-results-list-model";
import type { useSearchResultsScrollReset } from "./use-search-results-scroll-reset";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { CSSProperties, ReactNode } from "react";

type SearchComponentContentProps = { props: SearchComponentInnerProps } & Pick<
  ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
  | "shouldUseDashboardSearchComposerOverlay"
  | "resultsPaneLoadState"
  | "twitterClaimDashboardNotice"
  | "previewTwitterProfile"
  | "shouldShowInitialEmptyState"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    | "dashboardSearchComposerOverlayHeight"
    | "isDragSelectionActive"
    | "logic"
    | "contentEntities"
    | "state"
    | "selectionController"
    | "multiSelectActionButtonElement"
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
    | "dashboardViewType"
    | "shouldDockFiltersInline"
    | "isOverlaySelect"
    | "isSharedSearchMode"
    | "isMobilePhoneDashboard"
    | "shouldPadMobileDashboardResultsForFooter"
    | "currentUserId"
    | "searchResultDateFormat"
    | "sharedAssetUserId"
    | "dashboardCardViewType"
    | "isPhoneDashboardPreview"
    | "isMobileOverlaySelect"
  > &
  Pick<
    ReturnType<typeof getSearchFilterSidebarModel>,
    "usesControlledFilterSidebar"
  > &
  Pick<
    ReturnType<typeof useSearchDragSelection>,
    "setDragSelectionLassoElement" | "handleDragSelectionMouseDown"
  > &
  Pick<
    ReturnType<typeof useSearchResultsListModel>,
    | "inlineNotesContentViewId"
    | "inlineNotesSourceContext"
    | "mobilePullRefreshLogic"
    | "resultsViewMode"
    | "allResults"
    | "gridLayout"
    | "actualNumColumns"
    | "currentContentEntityId"
    | "resultsListSelection"
  > &
  Pick<
    ReturnType<typeof useSearchResultsScrollReset>,
    "handleSearchResultsScroll"
  > &
  Pick<ReturnType<typeof getDashboardSearchBarLayout>, "resultCardActions"> & {
    searchFilterbar: ReactNode;
    setContainerElement: (element: HTMLDivElement | null) => void;
    setSearchResultsScrollContainerElement: (
      element: HTMLDivElement | null,
    ) => void;
  };
export const SearchComponentContent = ({
  props,
  shouldUseDashboardSearchComposerOverlay,
  resultsPaneLoadState,
  twitterClaimDashboardNotice,
  previewTwitterProfile,
  shouldShowInitialEmptyState,
  dashboardSearchComposerOverlayHeight,
  isDragSelectionActive,
  logic,
  contentEntities,
  state,
  selectionController,
  multiSelectActionButtonElement,
  mobilePullRefreshIndicatorRef,
  savingContentEntityIds,
  aiSearchSetup,
  resultsQuery,
  loadMoreSentinelRef,
  scrollContainerRef,
  innerViewLogic,
  navigationScrollRequest,
  dashboardViewType,
  shouldDockFiltersInline,
  isOverlaySelect,
  isSharedSearchMode,
  isMobilePhoneDashboard,
  shouldPadMobileDashboardResultsForFooter,
  currentUserId,
  searchResultDateFormat,
  sharedAssetUserId,
  dashboardCardViewType,
  isPhoneDashboardPreview,
  isMobileOverlaySelect,
  usesControlledFilterSidebar,
  setDragSelectionLassoElement,
  handleDragSelectionMouseDown,
  inlineNotesContentViewId,
  inlineNotesSourceContext,
  mobilePullRefreshLogic,
  resultsViewMode,
  allResults,
  gridLayout,
  actualNumColumns,
  currentContentEntityId,
  resultsListSelection,
  handleSearchResultsScroll,
  resultCardActions,
  searchFilterbar,
  setContainerElement,
  setSearchResultsScrollContainerElement,
}: SearchComponentContentProps) => {
  const dashboardSearchComposerOverlayStyle =
    shouldUseDashboardSearchComposerOverlay
      ? ({
          "--memex-search-results-top-offset": `${dashboardSearchComposerOverlayHeight + (dashboardViewType === "desktop" ? 0 : DASHBOARD_SEARCH_COMPOSER_MOBILE_CLEARANCE_PX)}px`,
        } as CSSProperties)
      : undefined;
  return (
    <div
      className={cn(
        "flex",
        "h-full",
        "w-full",
        "relative",
        "min-h-0 min-w-0",
        props.disableResultsScroll &&
          cn("h-auto", "min-h-0", "overflow-visible"),
        shouldDockFiltersInline && cn("items-stretch", "gap-0"),
        isOverlaySelect && cn("overflow-hidden", "bg-background"),
        undefined,
      )}
      style={dashboardSearchComposerOverlayStyle}
    >
      {!usesControlledFilterSidebar && searchFilterbar}
      <div
        ref={setContainerElement}
        data-drag-selection-active={isDragSelectionActive ? "true" : undefined}
        className={cn(
          "relative",
          "text-foreground",
          "flex-1",
          "min-h-0",
          "w-full",
          "flex",
          "flex-col",
          "overflow-hidden",
          "z-2",
          props.disableResultsScroll &&
            cn("flex-none", "h-auto", "min-h-0", "overflow-visible"),
          isDragSelectionActive && cn("select-none"),
          isOverlaySelect &&
            cn("min-w-md", "max-w-full", "max-md:min-w-0", "max-md:max-w-full"),
          undefined,
        )}
      >
        <div
          ref={setDragSelectionLassoElement}
          className={cn(
            "border bg-accent",
            "absolute",
            "left-0",
            "top-0",
            "w-0",
            "h-0",
            "box-border",
            "z-10000",
            "pointer-events-none",
            "invisible",
            "",
            undefined,
          )}
        />
        {inlineNotesContentViewId != null &&
        props.renderNotesInline !== false ? (
          <SearchInlineNotesView
            logic={logic}
            contentEntities={contentEntities}
            inlineNotesContentViewId={inlineNotesContentViewId}
            props={props}
            dashboardViewType={dashboardViewType}
            state={state}
            inlineNotesSourceContext={inlineNotesSourceContext}
          />
        ) : (
          <SearchResultsRegion
            state={state}
            selectionController={selectionController}
            isSharedSearchMode={isSharedSearchMode}
            dashboardViewType={dashboardViewType}
            multiSelectActionButtonElement={multiSelectActionButtonElement}
            props={props}
            logic={logic}
            isMobilePhoneDashboard={isMobilePhoneDashboard}
            mobilePullRefreshIndicatorRef={mobilePullRefreshIndicatorRef}
            setSearchResultsScrollContainerElement={
              setSearchResultsScrollContainerElement
            }
            handleSearchResultsScroll={handleSearchResultsScroll}
            handleDragSelectionMouseDown={handleDragSelectionMouseDown}
            mobilePullRefreshLogic={mobilePullRefreshLogic}
            shouldPadMobileDashboardResultsForFooter={
              shouldPadMobileDashboardResultsForFooter
            }
            resultsViewMode={resultsViewMode}
            savingContentEntityIds={savingContentEntityIds}
            currentUserId={currentUserId}
            searchResultDateFormat={searchResultDateFormat}
            allResults={allResults}
            gridLayout={gridLayout}
            actualNumColumns={actualNumColumns}
            sharedAssetUserId={sharedAssetUserId}
            isOverlaySelect={isOverlaySelect}
            dashboardCardViewType={dashboardCardViewType}
            currentContentEntityId={currentContentEntityId}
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
        )}
      </div>
    </div>
  );
};
