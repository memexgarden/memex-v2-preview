import { SearchResultsSectionTitle } from "./search-results-section-title";
import { isSearchResultsSectionTitle } from "./search-results-sections";
import {
  SearchResultCardSlot,
  type SearchResultCardShared,
} from "./search-result-card-slot";
import type { SearchResultsListItem } from "./search-result-types";
import {
  SearchResultsGridPaginationPendingContentPreload,
  SearchResultsGridPaginationSkeletonItem,
} from "./search-results-grid-pagination";
import {
  SearchResultsDirectList,
  SearchResultsVirtualList,
} from "./search-results-lists";
import { SearchResultsLoadingSkeleton } from "./search-results-loading-skeleton";
import { getSearchResultsPaneHoldState } from "./search-results-pane-hold-state";
import type { SearchResultsPaneProps } from "./search-results-pane-props";
import {
  TWITTER_INSTALL_PROMO_DESCRIPTION,
  TwitterInstallPromoCard,
  getTwitterClaimDashboardNoticeTitle,
  isSearchResultsPromoItem,
} from "./search-results-promos";
import { SearchResultsWarnings } from "./search-results-warnings";
import { useSearchResultsPaneObservers } from "./use-search-results-pane-observers";
import { useSearchResultsPaneState } from "./use-search-results-pane-state";
import { useSearchResultsPaneVirtualLayout } from "./use-search-results-pane-virtual-layout";
import { getSearchResultsVirtualGridItemStyle } from "./virtual-grid-item-style";
import {
  Empty as EmptyState,
  EmptyDescription as EmptyStateDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle as EmptyStateTitle,
} from "@/features/core/ui/coss/empty";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { SearchIcon } from "@/features/icons/ui";
import { InlineErrorBox } from "@/features/core/ui/components/inline-error-box/index";
import { useEffect, type CSSProperties } from "react";

export const SearchResultsPane = (props: SearchResultsPaneProps) => {
  const paneState = useSearchResultsPaneState({ ...props });
  const observers = useSearchResultsPaneObservers({ ...props, ...paneState });
  const virtual = useSearchResultsPaneVirtualLayout({ ...props, ...paneState });
  const {
    UniversalResultCardComponent,
    isSingleColumnGrid,
    resultCardWidthMeasurementKey,
    paneLogic,
    contentEntitiesById,
    referencesByContentEntityId,
    cacheResources,
    TwitterProfileClaimCardComponent,
    navigationIndexByResultId,
    firstResultCardId,
    needsObservedCardWidth,
    setObservedResultCardElement,
  } = paneState;
  const {
    services,
    bgModules,
    events,
    globalLogic,
    currentUserId,
    deviceInfo,
    searchResultDateFormat,
    hasShadowRoot,
    shadowRoot,
    addContentEntitiesToCache,
    openVideoMiniPlayer,
    emitEvent,
    onRequestModeChange,
    selectionController,
    sharedAssetUserId,
    hasFocusedResult,
    query,
    resultsViewMode,
    resultCardActions,
    disableResultCardActions,
    selectOnlyResultInteractions,
    isSharedSearchMode,
    isOverlaySelect,
    displayContext,
    resultCardEditorContext,
    dashboardCardViewType,
    overrideChatThreadClick,
    currentContentEntityId,
    suppressedAnnotationReferenceEntityIds,
    resultPreviewMode,
    selectedReferenceMode,
    isReferenceModeLoading,
    onDeleteEntity,
    onSelectEntity,
    getResultLinkUrl,
    onReferenceModeChange,
    getResultCardOverrides,
    isResultEntityEditable,
    initialEditContentEntityId,
    initialEditRequestKey,
    forceExpandedContentEntityIds,
    maxExpandedResultCardHeight,
    gridLayout,
    contentEntitySetUpdateMode,
    onRegisterAnnotationEnterEdit,
    onRegisterAnnotationEditing,
    snippets,
    searchLogic,
    searchResultReferencesByContentEntityId,
    previewTwitterProfile,
    onClaimTwitterAccount,
    isClaimingTwitterAccount,
    onOpenPromoLearnMore,
    selectedIndex,
  } = props;
  const { handleResultCardFocus } = observers;
  // Read before the condition below. Otherwise React Compiler keeps `cardShared`
  // only while the whole layout, new on each scroll, stays the same.
  const { handleResultCardHeightMayChange } = virtual.virtualLayout;
  const cardShared: SearchResultCardShared | null =
    UniversalResultCardComponent == null
      ? null
      : {
          UniversalResultCardComponent,
          services,
          bgModules,
          events,
          globalLogic,
          currentUserId,
          deviceInfo,
          searchResultDateFormat,
          hasShadowRoot,
          shadowRoot,
          addContentEntitiesToCache,
          openVideoMiniPlayer,
          emitEvent,
          onRequestModeChange,
          selectionController,
          userId: sharedAssetUserId,
          hasFocusedResult,
          query,
          viewMode: resultsViewMode,
          actions: resultCardActions,
          disableResultCardActions,
          selectOnlyInteractions: selectOnlyResultInteractions,
          isSharedSearchMode,
          isOverlaySelect,
          displayContext,
          resultCardEditorContext,
          dashboardViewType: dashboardCardViewType,
          overrideChatThreadClick,
          currentContentEntityId,
          suppressedAnnotationReferenceEntityIds,
          previewMode: query.trim() ? resultPreviewMode : "chunks",
          selectedReferenceMode,
          isReferenceModeLoading,
          onDeleteEntity,
          onSelectEntity,
          getResultLinkUrl,
          onFocusResultIndex: handleResultCardFocus,
          onReferenceModeChange,
          getResultCardOverrides,
          isResultEntityEditable,
          initialEditContentEntityId,
          initialEditRequestKey,
          forceExpandedContentEntityIds,
          maxExpandedResultCardHeight,
          // A multi-column grid knows its card width before render;
          // other layouts use the width of the first mounted card.
          widthMeasurementKey:
            resultsViewMode === "grid" && !isSingleColumnGrid
              ? gridLayout.cardWidthPx
              : resultCardWidthMeasurementKey,
          onResultCardHeightMayChange: handleResultCardHeightMayChange,
          shouldWaitForAnnotationContent:
            contentEntitySetUpdateMode !== "patch",
          getRevealedAnnotationReadinessKey:
            paneLogic.getRevealedAnnotationReadinessKey,
          rememberRevealedAnnotationReadinessKey:
            paneLogic.rememberRevealedAnnotationReadinessKey,
          onRegisterAnnotationEnterEdit,
          onRegisterAnnotationEditing,
          snippets,
          detailsStore: searchLogic,
          claimSummaryScroll: searchLogic.claimSummaryScroll,
          selectSummaryErrorForEntity: searchLogic.selectSummaryErrorForEntity,
          contentEntitiesById,
          referencesByContentEntityId,
          searchResultReferencesByContentEntityId,
          resolveScopedCache: cacheResources.resolveStableScopedCache,
        };
  const renderResultsListItem = (
    item: SearchResultsListItem,
    heightMeasurementKey?: string,
  ) => {
    if (isSearchResultsSectionTitle(item)) {
      return <SearchResultsSectionTitle section={item.section} />;
    }
    if (isSearchResultsPromoItem(item)) {
      if (item.listItemType === "claim-twitter-account") {
        return previewTwitterProfile &&
          TwitterProfileClaimCardComponent != null ? (
          <TwitterProfileClaimCardComponent
            entity={previewTwitterProfile}
            onClaim={onClaimTwitterAccount}
            isClaiming={isClaimingTwitterAccount}
            bgModules={bgModules}
            runtimeConfig={services.runtimeConfig}
          />
        ) : null;
      }
      return (
        <TwitterInstallPromoCard
          title="Capture, search and summarize content on the fly"
          description={TWITTER_INSTALL_PROMO_DESCRIPTION}
          onOpenLearnMore={onOpenPromoLearnMore}
        />
      );
    }
    const navigationIndex = navigationIndexByResultId.get(item.id);
    if (navigationIndex == null || cardShared == null) {
      return null;
    }
    return (
      <SearchResultCardSlot
        shared={cardShared}
        entity={item}
        navigationIndex={navigationIndex}
        isSelected={selectedIndex === navigationIndex}
        heightMeasurementKey={heightMeasurementKey}
        onFrameElementChange={
          item.id === firstResultCardId && needsObservedCardWidth
            ? setObservedResultCardElement
            : undefined
        }
      />
    );
  };
  const holdState = getSearchResultsPaneHoldState({
    ...props,
    ...paneState,
    ...virtual,
  });
  const {
    allResults,
    loadState,
    loadMoreState,
    fullWidthSingleColumnCards,
    actualNumColumns,
  } = props;
  const { isHoldingResults } = holdState;
  // Effect: report the committed result list and its paint to search telemetry.
  useEffect(() => {
    searchLogic.reportCommittedSearchResults({
      results: allResults,
      loadState,
      loadMoreState,
      isHoldingResults,
    });
  }, [searchLogic, allResults, loadState, loadMoreState, isHoldingResults]);
  const getVirtualGridItemStyle = (
    lane: number,
    start: number,
  ): CSSProperties =>
    getSearchResultsVirtualGridItemStyle({
      lane,
      start,
      isSingleColumnGrid,
      fullWidthSingleColumnCards,
      cardWidthPx: gridLayout.cardWidthPx,
      gapPx: gridLayout.gapPx,
      numColumns: actualNumColumns,
    });
  const renderGridPaginationSkeletonItem = (skeletonIndex: number) => (
    <SearchResultsGridPaginationSkeletonItem
      {...props}
      skeletonIndex={skeletonIndex}
    />
  );
  const renderGridPaginationPendingContentPreload = () => (
    <SearchResultsGridPaginationPendingContentPreload
      {...virtual}
      {...paneState}
      renderResultsListItem={renderResultsListItem}
    />
  );
  const renderDirectResultsList = () => (
    <SearchResultsDirectList
      {...props}
      {...holdState}
      {...paneState}
      {...virtual}
      renderResultsListItem={renderResultsListItem}
    />
  );
  const renderVirtualResultsList = () => (
    <SearchResultsVirtualList
      {...props}
      {...paneState}
      {...holdState}
      {...virtual}
      getVirtualGridItemStyle={getVirtualGridItemStyle}
      renderGridPaginationSkeletonItem={renderGridPaginationSkeletonItem}
      renderResultsListItem={renderResultsListItem}
    />
  );
  const {
    shouldUseVirtualResultsList,
    hasSearchResultSetResults,
    shouldShowResultCardsLoadError,
    shouldHoldResultsForResultCardModule,
    shouldHoldResultsForVirtualItems,
    shouldRenderResultsList,
  } = holdState;
  const {
    filteredResultsCount,
    canLoadMore,
    isSelectionViewActive,
    renderLoadingState,
    renderResultsHeader,
    errorMessage,
    searchQualityWarning,
    searchPaginationWarning,
    onSetUpAiSearch,
    twitterClaimDashboardNotice,
    isMobilePhoneDashboard,
    onDismissTwitterClaimDashboardNotice,
    renderInitialEmptyState,
    loadMoreSentinelRef,
    hideEndOfResultsFooter,
  } = props;
  const { hasSelectedContent, visibleListResults } = paneState;
  const renderResultsList = () =>
    shouldUseVirtualResultsList
      ? renderVirtualResultsList()
      : renderDirectResultsList();
  const shouldRenderEndOfResultsFooter =
    hasSearchResultSetResults &&
    filteredResultsCount > 0 &&
    !canLoadMore &&
    loadState === "success" &&
    !isSelectionViewActive;
  const renderResultsLoadingSkeleton = () =>
    renderLoadingState?.() ?? (
      <SearchResultsLoadingSkeleton
        isDashboardList={displayContext === "dashboard"}
        isSingleColumnGrid={isSingleColumnGrid}
        gridLayout={gridLayout}
        actualNumColumns={actualNumColumns}
        resultsViewMode={resultsViewMode}
        testId="search-results-loading-skeleton"
      />
    );
  const renderLoadedResultsContent = () => (
    <>
      {renderResultsList()}
      {renderGridPaginationPendingContentPreload()}
    </>
  );
  return (
    <>
      {renderResultsHeader?.()}
      {!shouldShowResultCardsLoadError &&
        (loadState === "running" ||
          shouldHoldResultsForResultCardModule ||
          shouldHoldResultsForVirtualItems) &&
        renderResultsLoadingSkeleton()}
      {loadState === "error" || shouldShowResultCardsLoadError ? (
        <div
          className={cn(
            "w-full",
            "max-w-2xl",
            "mx-auto mt-8",
            "px-6",
            undefined,
          )}
        >
          <InlineErrorBox>
            {shouldShowResultCardsLoadError
              ? "The results could not be shown. Reload the page to try again."
              : (errorMessage ?? "Search failed")}
          </InlineErrorBox>
        </div>
      ) : loadState === "success" ? (
        shouldHoldResultsForResultCardModule ? null : (
          <>
            {errorMessage && <InlineErrorBox>{errorMessage}</InlineErrorBox>}
            {displayContext === "dashboard" && (
              <SearchResultsWarnings
                searchQualityWarning={searchQualityWarning}
                searchPaginationWarning={searchPaginationWarning}
                onSetUpAiSearch={onSetUpAiSearch}
              />
            )}
            {twitterClaimDashboardNotice != null && (
              <div
                className={cn(
                  "w-full",
                  "flex",
                  "justify-center",
                  "pb-6",
                  isMobilePhoneDashboard && cn("px-2 pb-4"),
                  undefined,
                )}
              >
                <TwitterInstallPromoCard
                  title={getTwitterClaimDashboardNoticeTitle(
                    twitterClaimDashboardNotice,
                  )}
                  description={TWITTER_INSTALL_PROMO_DESCRIPTION}
                  onDismiss={onDismissTwitterClaimDashboardNotice}
                  onOpenLearnMore={onOpenPromoLearnMore}
                />
              </div>
            )}
            {!hasSearchResultSetResults
              ? (renderInitialEmptyState?.() ?? (
                  <EmptyState>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <SearchIcon className="shrink-0" />
                      </EmptyMedia>
                      <EmptyStateTitle>No results found</EmptyStateTitle>
                      <EmptyStateDescription>
                        {query.trim() || hasSelectedContent
                          ? "Try adjusting your search terms"
                          : "You haven't saved anything yet"}
                      </EmptyStateDescription>
                    </EmptyHeader>
                  </EmptyState>
                ))
              : renderLoadedResultsContent()}
          </>
        )
      ) : shouldRenderResultsList && !shouldHoldResultsForResultCardModule ? (
        renderLoadedResultsContent()
      ) : null}
      <div
        ref={loadMoreSentinelRef}
        data-testid={"search-results-load-more-sentinel"}
        className={cn("w-full", "h-0.25", undefined)}
      />
      {loadMoreState === "running" &&
        loadState !== "running" &&
        visibleListResults.length > 0 &&
        resultsViewMode !== "grid" && (
          <SearchResultsLoadingSkeleton
            isPagination
            isDashboardList={displayContext === "dashboard"}
            isSingleColumnGrid={isSingleColumnGrid}
            gridLayout={gridLayout}
            actualNumColumns={actualNumColumns}
            resultsViewMode={resultsViewMode}
            testId="search-results-pagination-loading-skeleton"
          />
        )}
      {shouldRenderEndOfResultsFooter && (
        <div
          className={cn(
            "flex",
            "justify-center",
            "items-start",
            "box-border",
            "p-4",
            "w-full",
          )}
        >
          {!hideEndOfResultsFooter && (
            <div
              className={cn(
                "flex",
                "items-center",
                "justify-center",
                "gap-2",
                undefined,
              )}
            >
              <SearchIcon size="32px" className="shrink-0" />
              End of results
            </div>
          )}
        </div>
      )}
    </>
  );
};
