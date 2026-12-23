import type { ResultCardHeightChangeHandler } from "../result-cards";
import { SearchResultDetailsProvider } from "../result-cards/search-result-details";
import { getAnnotationResultContentReadinessKey } from "../result-cards/utils/annotation-reference-helpers";
import { SearchAnnotationCardReadinessLogic } from "./search-annotation-card-readiness-logic";
import { SearchResultEntity, type SearchLogic } from "./logic";
import { getSearchResultContentEntityId } from "../../utils/search-result-entities";
import { SearchSnippet, type SearchLogicState } from "./search-logic-types";
import {
  SearchResultCacheResourcesLogic,
  type SearchResultCacheSnapshot,
} from "./search-result-cache-resources-logic";
import {
  SearchContentResultCard,
  type SearchContentResultCardProps,
} from "./search-content-result-card";
import {
  EMPTY_RESULT_CARD_CACHE_REFERENCES,
  buildScopedSearchResultCardCache,
  getEffectiveSearchResultEntity,
  type SearchResultScopedCache,
} from "./search-result-scoped-cache";
import type { SelectedSearchResultEntity } from "./search-result-types";
import { SearchResultsPaneViewLogic } from "./search-results-pane-view-logic";
import { useLogic } from "@/features/core/logic/use-logic";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ComponentProps } from "react";

const EMPTY_SEARCH_SNIPPETS: SearchSnippet[] = [];
/** What all result cards of the pane share, and the maps each card reads its own entries from. */
export type SearchResultCardShared = Pick<
  SearchContentResultCardProps,
  | "UniversalResultCardComponent"
  | "services"
  | "bgModules"
  | "events"
  | "globalLogic"
  | "currentUserId"
  | "deviceInfo"
  | "searchResultDateFormat"
  | "hasShadowRoot"
  | "shadowRoot"
  | "addContentEntitiesToCache"
  | "openVideoMiniPlayer"
  | "emitEvent"
  | "onRequestModeChange"
  | "selectionController"
  | "userId"
  | "hasFocusedResult"
  | "query"
  | "viewMode"
  | "actions"
  | "selectOnlyInteractions"
  | "isSharedSearchMode"
  | "displayContext"
  | "resultCardEditorContext"
  | "dashboardViewType"
  | "overrideChatThreadClick"
  | "currentContentEntityId"
  | "suppressedAnnotationReferenceEntityIds"
  | "previewMode"
  | "selectedReferenceMode"
  | "isReferenceModeLoading"
  | "onDeleteEntity"
  | "onSelectEntity"
  | "getResultLinkUrl"
  | "onFocusResultIndex"
  | "onReferenceModeChange"
  | "getResultCardOverrides"
  | "isResultEntityEditable"
  | "initialEditContentEntityId"
  | "initialEditRequestKey"
  | "forceExpandedContentEntityIds"
  | "maxExpandedResultCardHeight"
  | "widthMeasurementKey"
  | "onRegisterAnnotationEnterEdit"
  | "onRegisterAnnotationEditing"
> & {
  disableResultCardActions?: boolean;
  isOverlaySelect: boolean;
  /** False while a patch updates the results in place: notes show at once. */
  shouldWaitForAnnotationContent: boolean;
  getRevealedAnnotationReadinessKey: SearchResultsPaneViewLogic["getRevealedAnnotationReadinessKey"];
  rememberRevealedAnnotationReadinessKey: SearchResultsPaneViewLogic["rememberRevealedAnnotationReadinessKey"];
  onResultCardHeightMayChange: ResultCardHeightChangeHandler;
  snippets: SearchLogicState["snippets"];
  detailsStore: ComponentProps<typeof SearchResultDetailsProvider>["store"];
  claimSummaryScroll: SearchLogic["claimSummaryScroll"];
  selectSummaryErrorForEntity: SearchLogic["selectSummaryErrorForEntity"];
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId: SearchResultCacheSnapshot["referencesByContentEntityId"];
  searchResultReferencesByContentEntityId: SearchResultScopedCache["referencesByContentEntityId"];
  resolveScopedCache: SearchResultCacheResourcesLogic["resolveStableScopedCache"];
};
type SearchResultCardSlotProps = {
  shared: SearchResultCardShared;
  entity: SearchResultEntity;
  navigationIndex: number;
  isSelected: boolean;
  heightMeasurementKey?: string;
  onFrameElementChange?: (element: HTMLDivElement | null) => void;
};
/**
 * One card of the results pane. It reads the card's own entries from the
 * result-wide maps, so React Compiler keeps the card element, and the card
 * does not render again, while those entries stay the same. A note card keeps
 * its own ready state and stays transparent until its content painted, so a
 * note becoming ready renders only this slot. A note that was shown before
 * stays visible when the virtualizer mounts its card again.
 */
export const SearchResultCardSlot = ({
  shared,
  entity,
  navigationIndex,
  isSelected,
  heightMeasurementKey,
  onFrameElementChange,
}: SearchResultCardSlotProps) => {
  const {
    snippets,
    contentEntitiesById,
    query,
    viewMode,
    isSharedSearchMode,
    suppressedAnnotationReferenceEntityIds,
  } = shared;
  const details = useLogicState(shared.detailsStore);
  const selectSummaryErrorCount = useLogicState(
    shared.selectSummaryErrorForEntity(getSearchResultContentEntityId(entity)),
  );
  const selectionContentId = (entity as SelectedSearchResultEntity)
    .selectedResultContentId;
  const itemSnippets =
    snippets[entity.id] ??
    (selectionContentId ? snippets[selectionContentId] : undefined) ??
    EMPTY_SEARCH_SNIPPETS;
  const hydratedEntity =
    contentEntitiesById[entity.id] ??
    (selectionContentId ? contentEntitiesById[selectionContentId] : undefined);
  const effectiveResultEntity = getEffectiveSearchResultEntity({
    entity,
    hydratedEntity: hydratedEntity,
  });
  const resultKey = effectiveResultEntity.renderKey ?? effectiveResultEntity.id;
  const { logic: annotationReadinessLogic, state: annotationReadinessState } =
    useLogic({
      LogicClass: SearchAnnotationCardReadinessLogic,
      deps: {},
      initialInputs: {
        resultKey,
        getRevealedReadinessKey: shared.getRevealedAnnotationReadinessKey,
        rememberRevealedReadinessKey:
          shared.rememberRevealedAnnotationReadinessKey,
      },
    });
  const hasStreamedBrowseDetails =
    effectiveResultEntity.hasStreamedBrowseDetails === true;
  const scopedCacheSnapshot = buildScopedSearchResultCardCache({
    entity: effectiveResultEntity,
    hydratedEntity: hydratedEntity,
    selectionContentId,
    contentEntitiesById: hasStreamedBrowseDetails
      ? hydratedEntity == null
        ? {}
        : { [hydratedEntity.id]: hydratedEntity }
      : contentEntitiesById,
    searchResultReferencesByContentEntityId: hasStreamedBrowseDetails
      ? EMPTY_RESULT_CARD_CACHE_REFERENCES
      : shared.searchResultReferencesByContentEntityId,
    referencesByContentEntityId: hasStreamedBrowseDetails
      ? EMPTY_RESULT_CARD_CACHE_REFERENCES
      : shared.referencesByContentEntityId,
    currentContentEntityId: shared.currentContentEntityId,
    suppressedAnnotationReferenceEntityIds,
  });
  const resultCardScopedCache = shared.resolveScopedCache(
    resultKey,
    scopedCacheSnapshot,
  );
  // The card shows the hydration state only while one of its references is
  // missing, so hydration finishing renders only the cards that waited.
  const cardAnnotationHydrationState =
    !hasStreamedBrowseDetails &&
    scopedCacheSnapshot.hasUnresolvedReferences &&
    details.annotationHydrationState !== "success"
      ? "running"
      : "success";
  // The card reads its note presence by the id of the entity it shows.
  const notePresenceContentId =
    entity.isFake && entity.fakeType === "pending-search-entry"
      ? entity.id
      : effectiveResultEntity.id;
  const shouldShowReferenceModeSelector =
    shared.isOverlaySelect &&
    !entity.isFake &&
    !isSharedSearchMode &&
    query.trim().length > 0 &&
    entity.searchChunkContext != null &&
    entity.type !== "chatThread" &&
    entity.type !== "annotation" &&
    entity.type !== "selector";
  const annotationContentReadinessKey =
    effectiveResultEntity.type === "annotation" && !hasStreamedBrowseDetails
      ? getAnnotationResultContentReadinessKey({
          annotation: effectiveResultEntity,
          referencesByContentEntityId:
            resultCardScopedCache.referencesByContentEntityId,
          query,
          viewMode,
          suppressedAnnotationReferenceEntityIds,
        })
      : undefined;
  // Only the card's notes parts follow its note presence, so a change does
  // not render the card.
  const card = (
    <SearchContentResultCard
      UniversalResultCardComponent={shared.UniversalResultCardComponent}
      services={shared.services}
      bgModules={shared.bgModules}
      events={shared.events}
      globalLogic={shared.globalLogic}
      currentUserId={shared.currentUserId}
      deviceInfo={shared.deviceInfo}
      searchResultDateFormat={shared.searchResultDateFormat}
      hasShadowRoot={shared.hasShadowRoot}
      shadowRoot={shared.shadowRoot}
      addContentEntitiesToCache={shared.addContentEntitiesToCache}
      openVideoMiniPlayer={shared.openVideoMiniPlayer}
      emitEvent={shared.emitEvent}
      onRequestModeChange={shared.onRequestModeChange}
      selectionController={shared.selectionController}
      entity={entity}
      hydratedEntity={hydratedEntity}
      selectionContentId={selectionContentId}
      userId={shared.userId}
      isSelected={isSelected}
      hasFocusedResult={shared.hasFocusedResult}
      query={query}
      snippets={itemSnippets}
      viewMode={viewMode}
      annotationHydrationState={cardAnnotationHydrationState}
      contentEntitiesById={resultCardScopedCache.contentEntitiesById}
      referencesByContentEntityId={
        resultCardScopedCache.referencesByContentEntityId
      }
      actions={shared.actions}
      index={navigationIndex}
      annotationContentReadinessKey={annotationContentReadinessKey}
      disableActions={
        shared.disableResultCardActions ||
        shared.selectOnlyInteractions ||
        (entity.isFake && entity.unsaved !== true) ||
        (isSharedSearchMode && entity.type !== "annotation")
      }
      suppressActionControls={shared.disableResultCardActions}
      selectOnlyInteractions={shared.selectOnlyInteractions}
      isSharedSearchMode={isSharedSearchMode}
      displayContext={shared.displayContext}
      resultCardEditorContext={shared.resultCardEditorContext}
      dashboardViewType={shared.dashboardViewType}
      overrideChatThreadClick={shared.overrideChatThreadClick}
      currentContentEntityId={shared.currentContentEntityId}
      suppressedAnnotationReferenceEntityIds={
        suppressedAnnotationReferenceEntityIds
      }
      previewMode={shared.previewMode}
      shouldShowReferenceModeSelector={shouldShowReferenceModeSelector}
      selectedReferenceMode={shared.selectedReferenceMode}
      isReferenceModeLoading={shared.isReferenceModeLoading}
      claimSummaryScroll={shared.claimSummaryScroll}
      selectSummaryErrorCount={selectSummaryErrorCount}
      onDeleteEntity={shared.onDeleteEntity}
      onSelectEntity={shared.onSelectEntity}
      getResultLinkUrl={shared.getResultLinkUrl}
      onFocusResultIndex={shared.onFocusResultIndex}
      onReferenceModeChange={shared.onReferenceModeChange}
      getResultCardOverrides={shared.getResultCardOverrides}
      isResultEntityEditable={shared.isResultEntityEditable}
      initialEditContentEntityId={shared.initialEditContentEntityId}
      initialEditRequestKey={shared.initialEditRequestKey}
      forceExpandedContentEntityIds={shared.forceExpandedContentEntityIds}
      maxExpandedResultCardHeight={shared.maxExpandedResultCardHeight}
      widthMeasurementKey={shared.widthMeasurementKey}
      heightMeasurementKey={heightMeasurementKey}
      onFrameElementChange={onFrameElementChange}
      onResultCardHeightMayChange={
        heightMeasurementKey == null
          ? undefined
          : shared.onResultCardHeightMayChange
      }
      onAnnotationContentReady={
        annotationReadinessLogic.handleAnnotationContentReady
      }
      onRegisterAnnotationEnterEdit={shared.onRegisterAnnotationEnterEdit}
      onRegisterAnnotationEditing={shared.onRegisterAnnotationEditing}
    />
  );
  if (annotationContentReadinessKey == null) {
    return (
      <SearchResultDetailsProvider
        store={shared.detailsStore}
        contentId={notePresenceContentId}
        referenceCache={
          hasStreamedBrowseDetails ? shared.globalLogic : undefined
        }
        onReferenceLayoutChange={
          hasStreamedBrowseDetails && heightMeasurementKey != null
            ? () => shared.onResultCardHeightMayChange(heightMeasurementKey)
            : undefined
        }
      >
        {card}
      </SearchResultDetailsProvider>
    );
  }
  const isAnnotationContentPending =
    shared.shouldWaitForAnnotationContent &&
    annotationReadinessState.readyKey !== annotationContentReadinessKey;
  return (
    <SearchResultDetailsProvider
      store={shared.detailsStore}
      contentId={notePresenceContentId}
    >
      <div
        aria-hidden={isAnnotationContentPending ? true : undefined}
        className={cn(
          "w-full",
          "min-w-0",
          "*:w-full",
          isAnnotationContentPending && cn("opacity-0", "pointer-events-none"),
        )}
      >
        {card}
      </div>
    </SearchResultDetailsProvider>
  );
};
