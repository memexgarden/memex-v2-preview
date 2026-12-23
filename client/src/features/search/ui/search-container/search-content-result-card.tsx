import type {
  ResultCardActions,
  ResultCardDataProps,
  ResultCardHeightChangeHandler,
  SearchResultPreviewMode,
} from "../result-cards";
import { SearchAnnotationResultLogic } from "./search-annotation-result-logic";
import { AnnotationSearchEditorFooter } from "./annotation-search-editor-footer";
import { SearchContentResultCardViewLogic } from "./search-content-result-card-view-logic";
import { SearchResultEntity } from "./logic";
import {
  SearchLogicDependencies,
  SearchSnippet,
  type SearchLogicState,
} from "./search-logic-types";
import { SearchResultReferenceModeSelect } from "./reference-mode-select";
import { NOOP } from "./search-container-constants";
import { getEffectiveSearchResultEntity } from "./search-result-scoped-cache";
import type { SearchResultCardOverrides } from "./search-result-types";
import {
  SearchSelectionController,
  useSearchSelectionValue,
} from "./selection-controller";
import { useLogic } from "@/features/core/logic/use-logic";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Spinner } from "@/features/core/ui/coss/spinner";
import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import type { DashboardViewType } from "@/features/dashboard/types";
import type { MemexEditorRef } from "@/features/editor/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
} from "react";

type SearchResultCardsModule = typeof import("../result-cards");
type LoadedUniversalResultCardComponent =
  SearchResultCardsModule["UniversalResultCard"];
export type SearchContentResultCardProps = ResultCardDataProps & {
  UniversalResultCardComponent: LoadedUniversalResultCardComponent;
  services: ExtUIContextType["services"];
  bgModules: ExtUIContextType["bgModules"];
  globalLogic: ExtUIContextType["globalLogic"];
  selectionController: SearchSelectionController;
  entity: SearchResultEntity;
  hydratedEntity?: ContentEntity;
  selectionContentId?: string;
  userId?: string;
  isSelected: boolean;
  hasFocusedResult: boolean;
  query: string;
  snippets: SearchSnippet[];
  viewMode: SearchLogicState["viewMode"];
  /** This card's view of the hydration: pending only while it waits for a reference. */
  annotationHydrationState: SearchLogicState["annotationHydrationState"];
  actions: ResultCardActions;
  index: number;
  disableActions: boolean;
  suppressActionControls?: boolean;
  selectOnlyInteractions?: boolean;
  isSharedSearchMode: boolean;
  displayContext?: SearchLogicDependencies["displayContext"];
  resultCardEditorContext?: "notes" | "search-results";
  dashboardViewType?: DashboardViewType;
  overrideChatThreadClick?: boolean;
  currentContentEntityId?: string;
  suppressedAnnotationReferenceEntityIds?: string[];
  previewMode: SearchResultPreviewMode;
  annotationContentReadinessKey?: string;
  shouldShowReferenceModeSelector: boolean;
  selectedReferenceMode: "chunk" | "summary";
  isReferenceModeLoading: boolean;
  selectSummaryErrorCount?: number;
  onDeleteEntity: (entityId: string) => void;
  onSelectEntity: (entity: SearchResultEntity) => void;
  getResultLinkUrl?: (entity: SearchResultEntity) => string | null;
  onFocusResultIndex: (
    index: number,
    event?: ReactMouseEvent<HTMLDivElement>,
  ) => void;
  onReferenceModeChange: (value: "chunk" | "summary") => void;
  getResultCardOverrides?: (
    entity: SearchResultEntity,
  ) => SearchResultCardOverrides | undefined;
  isResultEntityEditable?: (entity: SearchResultEntity) => boolean;
  initialEditContentEntityId?: string;
  initialEditRequestKey?: string | number;
  forceExpandedContentEntityIds?: string[];
  maxExpandedResultCardHeight?: string;
  widthMeasurementKey?: number;
  heightMeasurementKey?: string;
  onFrameElementChange?: (element: HTMLDivElement | null) => void;
  onResultCardHeightMayChange?: ResultCardHeightChangeHandler;
  onAnnotationContentReady?: (readinessKey: string) => void;
  onRegisterAnnotationEnterEdit?: (
    resultId: string,
    handler: () => void,
  ) => () => void;
  onRegisterAnnotationEditing?: (resultId: string) => () => void;
};
export const SearchContentResultCard = ({
  UniversalResultCardComponent,
  services,
  bgModules,
  events,
  globalLogic,
  contentEntitiesById,
  referencesByContentEntityId,
  currentUserId,
  deviceInfo,
  searchResultDateFormat,
  hasShadowRoot,
  shadowRoot,
  addContentEntitiesToCache,
  openVideoMiniPlayer,
  emitEvent,
  selectionController,
  entity,
  hydratedEntity,
  selectionContentId,
  userId,
  isSelected,
  hasFocusedResult,
  query,
  snippets,
  viewMode,
  annotationHydrationState,
  actions,
  index,
  disableActions,
  suppressActionControls,
  selectOnlyInteractions,
  isSharedSearchMode,
  displayContext,
  resultCardEditorContext,
  dashboardViewType,
  overrideChatThreadClick,
  currentContentEntityId,
  suppressedAnnotationReferenceEntityIds,
  previewMode,
  annotationContentReadinessKey,
  shouldShowReferenceModeSelector,
  selectedReferenceMode,
  isReferenceModeLoading,
  selectSummaryErrorCount,
  onDeleteEntity,
  onSelectEntity,
  getResultLinkUrl,
  onFocusResultIndex,
  onReferenceModeChange,
  getResultCardOverrides,
  isResultEntityEditable,
  initialEditContentEntityId,
  initialEditRequestKey,
  forceExpandedContentEntityIds,
  maxExpandedResultCardHeight,
  widthMeasurementKey,
  heightMeasurementKey,
  onFrameElementChange,
  onResultCardHeightMayChange,
  onAnnotationContentReady,
  onRegisterAnnotationEnterEdit,
  onRegisterAnnotationEditing,
}: SearchContentResultCardProps) => {
  const contentEntity =
    entity.isFake && entity.fakeType === "pending-search-entry"
      ? entity
      : getEffectiveSearchResultEntity({
          entity,
          hydratedEntity,
        });
  const annotationEditorRef = useRef<MemexEditorRef | null>(null);
  const summaryErrorAlertRef = useRef<HTMLDivElement | null>(null);
  const hadSelectSummaryErrorRef = useRef(false);
  const lastScrolledSummaryErrorCountRef = useRef(0);
  const hasSelectSummaryError = (selectSummaryErrorCount ?? 0) > 0;
  // Effect: re-measures this card's virtual row when its summary alert mounts or clears, and scrolls a new failure into view.
  useLayoutEffect(() => {
    const hadError = hadSelectSummaryErrorRef.current;
    hadSelectSummaryErrorRef.current = hasSelectSummaryError;
    if (hadError !== hasSelectSummaryError && heightMeasurementKey != null) {
      onResultCardHeightMayChange?.(heightMeasurementKey);
    }
    const nextErrorCount = selectSummaryErrorCount ?? 0;
    if (
      nextErrorCount > 0 &&
      lastScrolledSummaryErrorCountRef.current !== nextErrorCount
    ) {
      lastScrolledSummaryErrorCountRef.current = nextErrorCount;
      summaryErrorAlertRef.current?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [
    hasSelectSummaryError,
    heightMeasurementKey,
    onResultCardHeightMayChange,
    selectSummaryErrorCount,
  ]);
  const annotationEditorId =
    resultCardEditorContext === "notes"
      ? `notes-list-${contentEntity.id}`
      : `search-results-annotation-${contentEntity.id}`;
  const resultSelectionContentId = selectionContentId ?? contentEntity.id;
  // Only the card's own selection renders the card. The selection mode
  // (any result selected, "Show selected") reaches only the card parts that
  // show it, through `selectionMode`.
  const isMultiSelected = useSearchSelectionValue(
    selectionController,
    (selection) => selection.selectedContentIdSet.has(resultSelectionContentId),
  );
  const replyParentContentEntityId =
    resultCardEditorContext === "notes" &&
    currentContentEntityId != null &&
    currentContentEntityId !== contentEntity.id &&
    contentEntitiesById?.[currentContentEntityId]?.type === "annotation"
      ? currentContentEntityId
      : undefined;
  const logicInputs1: ConstructorParameters<
    typeof SearchAnnotationResultLogic
  >[0]["initialInputs"] = {
    contentEntitiesById: contentEntitiesById ?? {},
    referencesByContentEntityId: referencesByContentEntityId ?? {},
    annotationId: contentEntity.id,
    editorId: annotationEditorId,
    replyParentContentEntityId,
  };
  const { logic, state: annotationState } = useLogic({
    LogicClass: SearchAnnotationResultLogic,
    deps: { bgModules, globalLogic },
    inputs: logicInputs1,
  });
  const isCompletedPendingImage =
    entity.pendingImageUpload?.status === "complete";
  const cardOverrides = getResultCardOverrides?.(contentEntity);
  const isEditableAnnotation =
    contentEntity.type === "annotation" &&
    !isSharedSearchMode &&
    currentUserId != null &&
    contentEntity.user_id === currentUserId;
  const canEditAnnotation =
    isEditableAnnotation && (isResultEntityEditable?.(contentEntity) ?? true);
  const onDelete =
    isSharedSearchMode || (entity.isFake && !isCompletedPendingImage)
      ? undefined
      : getResultCardOverrides != null
        ? cardOverrides?.onDelete
        : () => onDeleteEntity(entity.id);
  const onSelect = () => {
    if (
      entity.isFake &&
      !isCompletedPendingImage &&
      (entity.fakeType === "pending-search-entry" ||
        entity.fakeType === "pending-image-upload")
    ) {
      return;
    }
    onSelectEntity(entity);
  };
  const cancelEditingAnnotation = () => {
    annotationEditorRef.current?.cancelEdit();
    logic.cancelEditingAnnotation();
  };
  const isEditingAnnotation =
    contentEntity.type === "annotation" && annotationState.isEditingAnnotation;
  const isInitialEditTarget =
    initialEditContentEntityId != null &&
    contentEntity.id === initialEditContentEntityId;
  const initialEditKey = isInitialEditTarget
    ? (initialEditRequestKey ?? initialEditContentEntityId)
    : null;
  const { logic: cardViewLogic, state: cardViewState } = useLogic({
    LogicClass: SearchContentResultCardViewLogic,
    deps: {
      openAnnotationEditor: logic.startEditingAnnotation,
      saveAnnotation: logic.saveEditedAnnotation,
      bgModules,
    },
    inputs: {
      contentEntityId: contentEntity.id,
      isAnnotation: contentEntity.type === "annotation",
      isInitialEditTarget,
      initialEditKey,
      canEditAnnotation,
      isEditingAnnotation,
    },
  });
  const startEditingAnnotation = cardViewLogic.startEditingAnnotation;
  const shouldKeepSavedAnnotationExpanded =
    cardViewState.shouldKeepSavedAnnotationExpanded;
  const setShouldKeepSavedAnnotationExpanded =
    cardViewLogic.setShouldKeepSavedAnnotationExpanded;
  const saveEditedAnnotation = (options?: EditorConfirmEditOptions) =>
    cardViewLogic.saveEditedAnnotation(annotationEditorRef.current, options);
  // Effect: registers this card's start-edit handler in the parent's keyboard handler map while the card can be edited, removed on unmount.
  useEffect(() => {
    if (
      onRegisterAnnotationEnterEdit == null ||
      contentEntity.type !== "annotation" ||
      !canEditAnnotation ||
      isEditingAnnotation
    ) {
      return;
    }
    return onRegisterAnnotationEnterEdit(entity.id, startEditingAnnotation);
  }, [
    canEditAnnotation,
    contentEntity.type,
    entity.id,
    isEditingAnnotation,
    onRegisterAnnotationEnterEdit,
    startEditingAnnotation,
  ]);
  // Effect: registers this card in the parent's set of open annotation editors while it is editing, removed on unmount.
  useEffect(() => {
    if (
      onRegisterAnnotationEditing == null ||
      contentEntity.type !== "annotation" ||
      !isEditingAnnotation
    ) {
      return;
    }
    return onRegisterAnnotationEditing(entity.id);
  }, [
    contentEntity.type,
    entity.id,
    isEditingAnnotation,
    onRegisterAnnotationEditing,
  ]);
  const shouldForceAnnotationExpanded =
    isEditingAnnotation ||
    shouldKeepSavedAnnotationExpanded ||
    forceExpandedContentEntityIds?.includes(contentEntity.id) === true;
  const shouldDisablePrimaryAnnotationClick =
    resultCardEditorContext === "notes" && contentEntity.type === "annotation";
  const getLinkUrl =
    getResultLinkUrl != null &&
    !entity.isFake &&
    !isEditingAnnotation &&
    !shouldDisablePrimaryAnnotationClick &&
    selectOnlyInteractions !== true
      ? () => getResultLinkUrl(entity)
      : undefined;

  return (
    <div
      data-bulk-selection-content-id={resultSelectionContentId}
      onMouseMove={(event) => onFocusResultIndex(index, event)}
      className={cn("relative", undefined)}
    >
      <UniversalResultCardComponent
        services={services}
        bgModules={bgModules}
        events={events}
        globalLogic={globalLogic}
        currentUserId={currentUserId}
        deviceInfo={deviceInfo}
        searchResultDateFormat={searchResultDateFormat}
        hasShadowRoot={hasShadowRoot}
        shadowRoot={shadowRoot}
        addContentEntitiesToCache={addContentEntitiesToCache}
        openVideoMiniPlayer={openVideoMiniPlayer}
        emitEvent={emitEvent}
        contentEntitiesById={contentEntitiesById}
        referencesByContentEntityId={referencesByContentEntityId}
        entity={contentEntity}
        selectionContentId={resultSelectionContentId}
        userId={userId}
        onClick={
          isEditingAnnotation || shouldDisablePrimaryAnnotationClick
            ? NOOP
            : onSelect
        }
        getLinkUrl={getLinkUrl}
        isSelected={isSelected}
        hasFocusedResult={hasFocusedResult}
        useExplicitDataOnly
        onDelete={onDelete}
        query={query}
        snippets={snippets}
        viewMode={viewMode}
        annotationHydrationState={annotationHydrationState}
        selectionMode={selectionController}
        isMultiSelected={isMultiSelected}
        actions={actions}
        index={index}
        disableActions={
          disableActions || selectOnlyInteractions || isEditingAnnotation
        }
        suppressActionControls={suppressActionControls}
        isSharedSearchMode={isSharedSearchMode}
        selectOnlyInteractions={selectOnlyInteractions}
        displayContext={displayContext}
        dashboardViewType={dashboardViewType}
        overrideChatThreadClick={
          overrideChatThreadClick === true || selectOnlyInteractions === true
        }
        currentContentEntityId={currentContentEntityId}
        suppressedAnnotationReferenceEntityIds={
          suppressedAnnotationReferenceEntityIds
        }
        uiContext={resultCardEditorContext ?? "search-results"}
        previewMode={previewMode}
        forceExpanded={shouldForceAnnotationExpanded}
        maxExpandedHeight={maxExpandedResultCardHeight}
        widthMeasurementKey={widthMeasurementKey}
        heightMeasurementKey={heightMeasurementKey}
        onFrameElementChange={onFrameElementChange}
        onResultCardHeightMayChange={onResultCardHeightMayChange}
        onAnnotationContentReady={onAnnotationContentReady}
        disableClickToExpand={isEditingAnnotation}
        isAnnotationEditing={isEditingAnnotation}
        annotationEditorId={annotationEditorId}
        annotationEditorRef={
          isEditingAnnotation
            ? (editor) =>
                cardViewLogic.setAnnotationEditorRef({
                  editor,
                  editorRef: annotationEditorRef,
                })
            : undefined
        }
        onAnnotationEditConfirm={(options) =>
          void saveEditedAnnotation(options)
        }
        onAnnotationEditCancel={cancelEditingAnnotation}
        footerOverride={
          isEditingAnnotation ? (
            <AnnotationSearchEditorFooter
              editorRef={annotationEditorRef}
              onCancel={cancelEditingAnnotation}
              onSave={() => void saveEditedAnnotation()}
            />
          ) : null
        }
        footerHeader={
          isEditingAnnotation ? undefined : cardOverrides?.footerHeader
        }
        footerActions={
          isEditingAnnotation ? undefined : cardOverrides?.footerActions
        }
        stickyMetadataFooter={cardOverrides?.stickyMetadataFooter}
        contentHeader={
          annotationState.saveAnnotationError != null ||
          hasSelectSummaryError ||
          (isEditingAnnotation &&
            cardViewState.focusAnnotationEditorError != null) ? (
            <>
              {cardOverrides?.contentHeader}
              {hasSelectSummaryError && (
                <Alert ref={summaryErrorAlertRef} variant="error" role="alert">
                  <AlertDescription>
                    Couldn’t load the summary. Select the result again to retry.
                  </AlertDescription>
                </Alert>
              )}
              {annotationState.saveAnnotationError != null && (
                <Alert variant="error" role="alert">
                  <AlertDescription>
                    The note could not be saved.
                  </AlertDescription>
                </Alert>
              )}
              {isEditingAnnotation &&
                cardViewState.focusAnnotationEditorError != null && (
                  <Alert variant="error" role="alert">
                    <AlertDescription>
                      The note editor could not receive focus.
                    </AlertDescription>
                  </Alert>
                )}
            </>
          ) : (
            cardOverrides?.contentHeader
          )
        }
        suppressAnnotationAuthorHeader={
          cardOverrides?.contentHeaderIncludesAnnotationAuthor
        }
        annotationContentReadinessKey={annotationContentReadinessKey}
        customActionItems={cardOverrides?.customActionItems}
        customMobileActionItems={cardOverrides?.customMobileActionItems}
        onEdit={
          canEditAnnotation && !isEditingAnnotation
            ? startEditingAnnotation
            : undefined
        }
        onDoubleClick={
          canEditAnnotation && !isEditingAnnotation
            ? startEditingAnnotation
            : undefined
        }
        afterTags={
          shouldShowReferenceModeSelector && !isEditingAnnotation ? (
            <div
              role="presentation"
              onMouseDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
              className={cn(
                "flex",
                "items-center",
                "gap-1",
                "min-w-0",
                undefined,
              )}
            >
              {isReferenceModeLoading && (
                <div
                  className={cn(
                    "flex",
                    "items-center",
                    "justify-center",
                    undefined,
                  )}
                >
                  <Spinner role={"status"} aria-label={"Loading"} />
                </div>
              )}
              <SearchResultReferenceModeSelect
                selectedReferenceMode={selectedReferenceMode}
                isReferenceModeLoading={isReferenceModeLoading}
                onReferenceModeChange={onReferenceModeChange}
              />
            </div>
          ) : null
        }
      />
    </div>
  );
};
