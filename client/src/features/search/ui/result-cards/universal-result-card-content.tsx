import { GroupedAnnotationParentHeader } from "./grouped-annotation-parent-header";
import { UniversalResultCardFrame } from "./universal-result-card-frame";
import { getUniversalResultCardShrinkMeasurementKey } from "./universal-result-card-shrink-measurement";
import { useUniversalResultCardData } from "./use-universal-result-card-data";
import { type ResultCardTextBodyLayout } from "./utils/text-body-layout";
import {
  getMatchedMediaIndices,
  getResultCardSnippets,
  hasImageBackedChunkMatch,
} from "./utils/top-level-helpers";
import { SearchResultEntity } from "../search-container/logic";
import { type ResultCardObservedState } from "./result-card-observer-and-tags";
import { createElement, type ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Badge } from "@/features/core/ui/coss/badge";
import { Spinner } from "@/features/core/ui/coss/spinner";
import {
  getAnnotationReferenceHeaderText,
  resolveAnnotationReferenceEntityFromCache,
} from "@/features/core/utils/annotation-export";
import { getNativeTitle } from "@/features/core/utils/native-title";
import { RowMediaPlaceholder } from "../content-types/annotation";
import { renderResultCardContentForType } from "../content-types/render-result-card-content";
import type {
  ResultCardChildren,
  ResultCardShrinkMode,
  UniversalResultCardResolvedProps,
} from "./result-card-types";
import { ResultCardWithInjectedContext } from "./result-card";
export const UniversalResultCardContent = ({
  observedState,
  contentId,
  selectionContentId,
  entity: passedEntity,
  currentContentEntityId,
  suppressedAnnotationReferenceEntityIds,
  actions,
  index = 0,
  disableActions = false,
  suppressActionControls = false,
  selectOnlyInteractions = false,
  query = "",
  snippets: resultSnippets,
  viewMode,
  annotationHydrationState,
  selectionMode,
  isMultiSelected = false,
  hasFocusedResult = false,
  uiContext = "search-results",
  previewMode = "chunks",
  disableClickToExpand = false,
  bookTitleSectionVisibility = "hover",
  bookCoverImageSourceMode = "resolved",
  context,
  ...props
}: UniversalResultCardResolvedProps & {
  observedState: ResultCardObservedState;
}) => {
  const {
    referenceResolutionState,
    services,
    bgModules,
    displayContext,
    viewLogic,
    viewState,
    contentEntitiesById,
    referencesByContentEntityId,
    currentUserId,
    searchResultDateFormat,
    contentEntityResolver,
    cardDataProps,
    readOnlyEditorRuntime,
    entity,
    selectionActionContentId,
    effectiveSearchEntity,
  } = useUniversalResultCardData({
    props,
    context,
    observedState,
    passedEntity,
    contentId,
    selectionContentId,
  });
  if (!entity) {
    const isReferenceLoading = referenceResolutionState === "loading";
    return (
      <div className="flex items-center gap-2 p-2">
        {isReferenceLoading && <Spinner className="size-3" />}
        <span>
          {isReferenceLoading ? "Loading reference..." : "Reference not found"}
        </span>
      </div>
    );
  }
  const commonProps = {
    entity,
    resultActions: actions,
    index,
    isSelected: props.isSelected || false,
    onClick: props.onClick || (() => {}),
    onDoubleClick: props.onDoubleClick,
    onEdit: props.onEdit,
    onDelete: props.onDelete,
  };
  let children: ResultCardChildren = null;
  let media: ReactNode = null;
  let beforeTags: ReactNode = null;
  let footerActions: ReactNode = props.footerActions as ReactNode;
  let shouldRenderDatePillInMetadataFooterForList = false;
  let actionsPosition: "center-right" | "top-right" = "center-right";
  let tooltip: string | undefined = props.tooltip as string | undefined;
  let shrinkMode: ResultCardShrinkMode =
    (props.shrinkMode as ResultCardShrinkMode | undefined) ?? "none";
  let collapsedTextLines = props.collapsedTextLines as number | undefined;
  let fixedCollapsedHeight = props.fixedCollapsedHeight as number | undefined;
  let forceShrinkable = false;
  let forceOverlayMetadataFooter = false;
  let useOverlayCollapseControl = false;
  let wrapListContentColumn = true;
  let preserveTagsWhenShrunk = false;
  let suppressRowMediaPlaceholder = false;
  let usesNestedRowMediaSlots = false;
  let pretextTextBody: ResultCardTextBodyLayout | null | undefined;
  let forceExpandedFromContentRenderSpec = false;
  let annotationPreviewShrinkMetadata:
    | {
        isShrinkable: boolean;
      }
    | undefined;
  let cardOnClick = props.onClick || (() => {});
  const rawChunkMatches = (entity as SearchResultEntity).searchChunkMatches;
  const shouldShowChunkPreviews =
    previewMode === "chunks" && query.trim().length > 0;
  const snippets = shouldShowChunkPreviews
    ? getResultCardSnippets({
        propsSnippets: resultSnippets,
      })
    : [];
  const previewChunkMatches = shouldShowChunkPreviews
    ? rawChunkMatches
    : undefined;
  const matchedMediaIndices = getMatchedMediaIndices(rawChunkMatches);
  const hasImageBackedMatch = hasImageBackedChunkMatch(rawChunkMatches);
  const getCopyContext = () => ({
    entity,
    services,
    bgModules,
    contentEntitiesById: effectiveSearchEntity?.hasStreamedBrowseDetails
      ? (contentEntityResolver?.getContentEntitiesById() ?? contentEntitiesById)
      : contentEntitiesById,
    referencesByContentEntityId: effectiveSearchEntity?.hasStreamedBrowseDetails
      ? (contentEntityResolver?.getReferencesByContentEntityId() ??
        referencesByContentEntityId)
      : referencesByContentEntityId,
    currentUserId,
  });
  const getCopyResultText = () => viewLogic.getCopyResultText(getCopyContext());
  const copyResult = () => viewLogic.copyResult(getCopyContext());
  const copyEmbeddedNoteLink = async (): Promise<boolean> => {
    if (entity.type !== "annotation") {
      return false;
    }
    return viewLogic.copyEmbeddedNoteLink({
      entity,
      bgModules,
      clipboard: services?.clipboard,
    });
  };
  const pendingImageUpload = (entity as SearchResultEntity).pendingImageUpload;
  const isPendingSearchEntry =
    (entity as SearchResultEntity).fakeType === "pending-search-entry";
  const pendingSearchEntryLoadState =
    (entity as SearchResultEntity).pendingSearchEntryLoadState ?? "running";
  const pendingSearchEntryDisplay =
    (entity as SearchResultEntity).pendingSearchEntryDisplay ?? "placeholder";
  const pendingSearchEntryErrorMessage = (entity as SearchResultEntity)
    .pendingSearchEntryErrorMessage;
  const pendingSearchEntryFailedUrlInboxEntryId = (entity as SearchResultEntity)
    .pendingSearchEntryFailedUrlInboxEntryId;
  const shouldRenderPendingSearchEntryEntity =
    isPendingSearchEntry && pendingSearchEntryDisplay === "entity";
  const shouldShowPendingAuthorImageLoading =
    shouldRenderPendingSearchEntryEntity &&
    pendingSearchEntryLoadState === "running" &&
    (entity as SearchResultEntity).pendingSearchEntryShowAuthorImageLoading ===
      true;
  const contentRenderSpec = renderResultCardContentForType({
    entity,
    props,
    cardDataProps,
    actions,
    query,
    viewMode,
    uiContext,
    previewMode,
    snippets: snippets ?? [],
    previewChunkMatches,
    matchedMediaIndices,
    hasImageBackedMatch,
    pendingImageUpload,
    isPendingSearchEntry,
    pendingSearchEntryLoadState,
    pendingSearchEntryDisplay,
    pendingSearchEntryErrorMessage,
    pendingSearchEntryFailedUrlInboxEntryId,
    shouldRenderPendingSearchEntryEntity,
    shouldShowPendingAuthorImageLoading,
    isStreamingImport:
      observedState.isSavingEntity === true && !isPendingSearchEntry,
    bgModules,
    runtimeConfig: services!.runtimeConfig,
    searchResultDateFormat,
    contentEntitiesById,
    referencesByContentEntityId,
    currentUserId,
    currentContentEntityId,
    readOnlyEditorRuntime,
    contentEntityResolver,
    suppressedAnnotationReferenceEntityIds,
    annotationHydrationState,
    openChatThread: viewLogic.openChatThread,
    handleYoutubeSegmentClick: viewLogic.handleYoutubeSegmentClick,
    bookTitleSectionVisibility,
    bookCoverImageSourceMode,
    quotedContentLoad: {
      referenceId: viewState.quoteLoadReferenceId,
      state: viewState.quoteLoadState,
    },
    initialShrinkMode: shrinkMode,
    initialCollapsedTextLines: collapsedTextLines,
    initialTooltip: tooltip,
    initialCardOnClick: cardOnClick,
    NestedResultCard: ResultCardWithInjectedContext,
  });
  if (contentRenderSpec.returnNull) {
    return null;
  }
  if ("children" in contentRenderSpec) {
    children = contentRenderSpec.children;
  }
  if ("media" in contentRenderSpec) {
    media = contentRenderSpec.media;
  }
  if ("beforeTags" in contentRenderSpec) {
    beforeTags = contentRenderSpec.beforeTags;
  }
  if ("footerActions" in contentRenderSpec) {
    footerActions = contentRenderSpec.footerActions;
  }
  if ("shouldRenderDatePillInMetadataFooterForList" in contentRenderSpec) {
    shouldRenderDatePillInMetadataFooterForList =
      contentRenderSpec.shouldRenderDatePillInMetadataFooterForList ?? false;
  }
  if ("actionsPosition" in contentRenderSpec) {
    actionsPosition = contentRenderSpec.actionsPosition ?? actionsPosition;
  }
  if ("tooltip" in contentRenderSpec) {
    tooltip = contentRenderSpec.tooltip;
  }
  if ("shrinkMode" in contentRenderSpec) {
    shrinkMode = contentRenderSpec.shrinkMode ?? shrinkMode;
  }
  if ("collapsedTextLines" in contentRenderSpec) {
    collapsedTextLines = contentRenderSpec.collapsedTextLines;
  }
  if ("fixedCollapsedHeight" in contentRenderSpec) {
    fixedCollapsedHeight = contentRenderSpec.fixedCollapsedHeight;
  }
  if ("forceShrinkable" in contentRenderSpec) {
    forceShrinkable = contentRenderSpec.forceShrinkable ?? false;
  }
  if ("forceExpanded" in contentRenderSpec) {
    forceExpandedFromContentRenderSpec =
      contentRenderSpec.forceExpanded ?? false;
  }
  if ("forceOverlayMetadataFooter" in contentRenderSpec) {
    forceOverlayMetadataFooter =
      contentRenderSpec.forceOverlayMetadataFooter ?? false;
  }
  if ("useOverlayCollapseControl" in contentRenderSpec) {
    useOverlayCollapseControl =
      contentRenderSpec.useOverlayCollapseControl ?? false;
  }
  if ("wrapListContentColumn" in contentRenderSpec) {
    wrapListContentColumn = contentRenderSpec.wrapListContentColumn ?? true;
  }
  if ("preserveTagsWhenShrunk" in contentRenderSpec) {
    preserveTagsWhenShrunk = contentRenderSpec.preserveTagsWhenShrunk ?? false;
  }
  if ("suppressRowMediaPlaceholder" in contentRenderSpec) {
    suppressRowMediaPlaceholder =
      contentRenderSpec.suppressRowMediaPlaceholder ?? false;
  }
  if ("usesNestedRowMediaSlots" in contentRenderSpec) {
    usesNestedRowMediaSlots =
      contentRenderSpec.usesNestedRowMediaSlots ?? false;
  }
  if ("pretextTextBody" in contentRenderSpec) {
    pretextTextBody = contentRenderSpec.pretextTextBody;
  }
  if ("annotationPreviewShrinkMetadata" in contentRenderSpec) {
    annotationPreviewShrinkMetadata =
      contentRenderSpec.annotationPreviewShrinkMetadata;
  }
  if ("cardOnClick" in contentRenderSpec) {
    cardOnClick = contentRenderSpec.cardOnClick ?? cardOnClick;
  }
  const groupedParentResultId =
    entity.type === "annotation"
      ? (entity as SearchResultEntity).groupedParentResultId
      : undefined;
  if (groupedParentResultId) {
    const groupedParentEntity = resolveAnnotationReferenceEntityFromCache({
      cache: contentEntitiesById,
      annotationId: entity.id,
      relatedContentIds: [groupedParentResultId],
    });
    const groupedParentHeaderText =
      getAnnotationReferenceHeaderText(groupedParentEntity);
    const annotationChildren = children;
    children = (renderParams) => (
      <>
        {
          <GroupedAnnotationParentHeader
            groupedParentEntity={groupedParentEntity}
            groupedParentHeaderText={groupedParentHeaderText}
            bgModules={bgModules}
            services={services}
          />
        }
        {typeof annotationChildren === "function"
          ? annotationChildren(renderParams)
          : annotationChildren}
      </>
    );
  }
  if (viewMode === "list" && media == null && !suppressRowMediaPlaceholder) {
    media = <RowMediaPlaceholder entityType={entity.type} />;
  }
  if (
    shouldRenderPendingSearchEntryEntity &&
    pendingSearchEntryLoadState === "running"
  ) {
    tooltip = "Processing saved content";
    if (beforeTags == null) {
      beforeTags = (
        <Badge
          render={createElement("div")}
          className={cn(
            "shrink-0",
            undefined,
            "cursor-default",
            "",
            undefined,
            undefined,
          )}
        >
          <Spinner className="size-3" />
          <span>Processing</span>
        </Badge>
      );
    }
  }
  const kindleImportSaveState = (entity as SearchResultEntity)
    .kindleImportSaveState;
  if (kindleImportSaveState === "saving") {
    tooltip = "Saving Kindle import";
    if (beforeTags == null) {
      beforeTags = (
        <Badge
          render={createElement("div")}
          className={cn(
            "shrink-0",
            undefined,
            "cursor-default",
            "",
            undefined,
            undefined,
          )}
        >
          <Spinner className="size-3" />
          <span>Saving</span>
        </Badge>
      );
    }
  } else if (kindleImportSaveState === "error" && beforeTags == null) {
    beforeTags = (
      <Badge
        title={getNativeTitle(
          (entity as SearchResultEntity).kindleImportSaveError,
        )}
        render={createElement("div")}
        className={cn("shrink-0", undefined)}
      >
        {"Save failed"}
      </Badge>
    );
  } else if (kindleImportSaveState === "skipped" && beforeTags == null) {
    beforeTags = (
      <Badge
        title={getNativeTitle(
          (entity as SearchResultEntity).kindleImportSaveError,
        )}
        render={createElement("div")}
        className={cn("shrink-0", undefined)}
      >
        {"Skipped"}
      </Badge>
    );
  }
  const { shrinkMeasurementKey } = getUniversalResultCardShrinkMeasurementKey({
    entity,
    referencesByContentEntityId,
    contentEntitiesById,
    annotationHydrationState,
    previewMode,
    viewMode,
    query,
    media,
    shrinkMode,
    props,
    snippets,
  });
  if (effectiveSearchEntity?.relevanceScore != null) {
    beforeTags = (
      <>
        <Badge
          variant="secondary"
          title={
            effectiveSearchEntity.relevanceExplanation ??
            `Relevance ${effectiveSearchEntity.relevanceScore} of 5`
          }
          aria-label={`Relevance ${effectiveSearchEntity.relevanceScore} of 5`}
        >
          {effectiveSearchEntity.relevanceScore}/5 relevant
        </Badge>
        {beforeTags}
      </>
    );
  }
  return (
    <UniversalResultCardFrame
      cardDataProps={cardDataProps}
      entity={entity}
      commonProps={commonProps}
      props={props}
      cardOnClick={cardOnClick}
      copyResult={copyResult}
      getCopyResultText={getCopyResultText}
      copyEmbeddedNoteLink={copyEmbeddedNoteLink}
      actionsPosition={actionsPosition}
      tooltip={tooltip}
      beforeTags={beforeTags}
      media={media}
      selectionActionContentId={selectionActionContentId}
      disableActions={disableActions}
      suppressActionControls={suppressActionControls}
      selectOnlyInteractions={selectOnlyInteractions}
      displayContext={displayContext}
      pendingImageUpload={pendingImageUpload}
      uiContext={uiContext}
      viewMode={viewMode}
      shrinkMode={shrinkMode}
      collapsedTextLines={collapsedTextLines}
      preserveTagsWhenShrunk={preserveTagsWhenShrunk}
      fixedCollapsedHeight={fixedCollapsedHeight}
      forceShrinkable={forceShrinkable}
      annotationHydrationState={annotationHydrationState}
      disableClickToExpand={disableClickToExpand}
      forceExpandedFromContentRenderSpec={forceExpandedFromContentRenderSpec}
      footerActions={footerActions}
      forceOverlayMetadataFooter={forceOverlayMetadataFooter}
      shouldRenderDatePillInMetadataFooterForList={
        shouldRenderDatePillInMetadataFooterForList
      }
      wrapListContentColumn={wrapListContentColumn}
      usesNestedRowMediaSlots={usesNestedRowMediaSlots}
      useOverlayCollapseControl={useOverlayCollapseControl}
      selectionMode={selectionMode}
      isMultiSelected={isMultiSelected}
      hasFocusedResult={hasFocusedResult}
      annotationPreviewShrinkMetadata={annotationPreviewShrinkMetadata}
      pretextTextBody={pretextTextBody}
      shrinkMeasurementKey={shrinkMeasurementKey}
    >
      {children}
    </UniversalResultCardFrame>
  );
};
