import type {
  ContentEntity,
  LinkedInContentEntity,
} from "@app/common/features/page-interactions/types";
import { hasTwitterQuoteReference } from "./utils/top-level-helpers";
import type {
  ResultCardChildren,
  ResultCardDataProps,
  ResultCardHeightChangeHandler,
  ResultCardProps,
  ResultCardShrinkMode,
  UniversalResultCardResolvedProps,
} from "./result-card-types";
import { ResultCard } from "./result-card";
import { type ResultCardTextBodyLayout } from "./utils/text-body-layout";
import { type ResultCardAnnotationHydrationState } from "./utils/top-level-helpers";
import type { ResultCardViewMode } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import type { DashboardViewType } from "@/features/dashboard/types";
import { type ResultCardSelectionModeSource } from "./selection-mode";
import { type MouseEvent, type ReactNode } from "react";
import { formatDateTime } from "./utils/format-search-result-date";

const hasQuotedContentReference = (entity: ContentEntity): boolean =>
  hasTwitterQuoteReference(entity) ||
  (entity.type === "linkedin" &&
    typeof (entity as LinkedInContentEntity).quote_post === "string" &&
    (entity as LinkedInContentEntity).quote_post!.trim().length > 0);
export const UniversalResultCardFrame = ({
  cardDataProps,
  entity,
  commonProps,
  props,
  cardOnClick,
  copyResult,
  getCopyResultText,
  copyEmbeddedNoteLink,
  actionsPosition,
  tooltip,
  beforeTags,
  media,
  selectionActionContentId,
  disableActions,
  suppressActionControls,
  selectOnlyInteractions,
  displayContext,
  pendingImageUpload,
  uiContext,
  viewMode,
  shrinkMode,
  collapsedTextLines,
  preserveTagsWhenShrunk,
  fixedCollapsedHeight,
  forceShrinkable,
  annotationHydrationState,
  disableClickToExpand,
  forceExpandedFromContentRenderSpec,
  footerActions,
  forceOverlayMetadataFooter,
  shouldRenderDatePillInMetadataFooterForList,
  wrapListContentColumn,
  usesNestedRowMediaSlots,
  useOverlayCollapseControl,
  selectionMode,
  isMultiSelected,
  hasFocusedResult,
  annotationPreviewShrinkMetadata,
  pretextTextBody,
  shrinkMeasurementKey,
  children,
}: {
  cardDataProps: ResultCardDataProps;
  entity: SearchResultEntity;
  commonProps: Pick<
    ResultCardProps,
    "entity" | "resultActions" | "index" | "onClick" | "onDoubleClick"
  > & { isSelected: unknown; onEdit: unknown; onDelete: unknown };
  props: UniversalResultCardResolvedProps;
  cardOnClick: (e?: MouseEvent) => void;
  copyResult: () => Promise<boolean>;
  getCopyResultText: () => Promise<string | null>;
  copyEmbeddedNoteLink: () => Promise<boolean>;
  actionsPosition: "center-right" | "top-right";
  tooltip: string | undefined;
  beforeTags: ReactNode;
  media: ReactNode;
  selectionActionContentId: string | undefined;
  disableActions: boolean;
  suppressActionControls: boolean;
  selectOnlyInteractions: boolean;
  displayContext: "overlay-select" | "dashboard" | "sidebar" | undefined;
  pendingImageUpload: SearchResultEntity["pendingImageUpload"];
  uiContext: "notes" | "search-results";
  viewMode: ResultCardViewMode | undefined;
  shrinkMode: ResultCardShrinkMode;
  collapsedTextLines: number | undefined;
  preserveTagsWhenShrunk: boolean;
  fixedCollapsedHeight: number | undefined;
  forceShrinkable: boolean;
  annotationHydrationState: ResultCardAnnotationHydrationState | undefined;
  disableClickToExpand: boolean;
  forceExpandedFromContentRenderSpec: boolean;
  footerActions: ReactNode;
  forceOverlayMetadataFooter: boolean;
  shouldRenderDatePillInMetadataFooterForList: boolean;
  wrapListContentColumn: boolean;
  usesNestedRowMediaSlots: boolean;
  useOverlayCollapseControl: boolean;
  selectionMode: ResultCardSelectionModeSource | undefined;
  isMultiSelected: boolean;
  hasFocusedResult: boolean;
  annotationPreviewShrinkMetadata: { isShrinkable: boolean } | undefined;
  pretextTextBody: ResultCardTextBodyLayout | null | undefined;
  shrinkMeasurementKey: string;
  children: ResultCardChildren;
}) => (
  <ResultCard
    {...cardDataProps}
    key={entity.id}
    {...commonProps}
    isSelected={(props.isSelected as boolean) || false}
    onClick={cardOnClick}
    getLinkUrl={props.getLinkUrl}
    onEdit={props.onEdit as (() => void) | undefined}
    onDelete={props.onDelete as () => void}
    onCopy={copyResult}
    getCopyText={getCopyResultText}
    onCopyEmbedLink={copyEmbeddedNoteLink}
    actionsPosition={actionsPosition}
    tooltip={tooltip || `Saved ${formatDateTime(entity.created_at)}`}
    beforeTags={beforeTags}
    afterTags={props.afterTags as ReactNode}
    media={media}
    selectionContentId={selectionActionContentId}
    disableActions={disableActions}
    suppressActionControls={suppressActionControls}
    selectOnlyInteractions={selectOnlyInteractions}
    dashboardViewType={props.dashboardViewType as DashboardViewType | undefined}
    displayContext={displayContext}
    uploadState={pendingImageUpload}
    uiContext={uiContext}
    viewMode={viewMode}
    shrinkMode={shrinkMode}
    collapsedTextLines={collapsedTextLines}
    preserveTagsWhenShrunk={preserveTagsWhenShrunk}
    fixedCollapsedHeight={fixedCollapsedHeight}
    forceShrinkable={forceShrinkable}
    annotationHydrationState={annotationHydrationState}
    widthMeasurementKey={props.widthMeasurementKey as number | undefined}
    heightMeasurementKey={props.heightMeasurementKey as string | undefined}
    maxExpandedHeight={props.maxExpandedHeight}
    onFrameElementChange={
      props.onFrameElementChange as
        ((element: HTMLDivElement | null) => void) | undefined
    }
    onResultCardHeightMayChange={
      props.onResultCardHeightMayChange as
        ResultCardHeightChangeHandler | undefined
    }
    disableClickToExpand={disableClickToExpand}
    forceExpanded={
      (props.forceExpanded as boolean | undefined) ||
      forceExpandedFromContentRenderSpec
    }
    contentHeader={props.contentHeader as ReactNode}
    suppressAnnotationAuthorHeader={
      props.suppressAnnotationAuthorHeader as boolean | undefined
    }
    footerHeader={props.footerHeader as ReactNode}
    footerActions={footerActions}
    stickyMetadataFooter={props.stickyMetadataFooter as boolean | undefined}
    footerOverride={props.footerOverride as ReactNode}
    forceOverlayMetadataFooter={forceOverlayMetadataFooter}
    shouldRenderDatePillInMetadataFooterForList={
      shouldRenderDatePillInMetadataFooterForList
    }
    wrapListContentColumn={wrapListContentColumn}
    usesNestedRowMediaSlots={usesNestedRowMediaSlots}
    customActionItems={props.customActionItems as ReactNode}
    customMobileActionItems={props.customMobileActionItems as ReactNode}
    isSharedSearchMode={props.isSharedSearchMode as boolean | undefined}
    hideMetadataFooter={
      (entity as SearchResultEntity).fakeType === "add-everything" ||
      (entity as SearchResultEntity).fakeType === "add-current-page" ||
      (props.hideMetadataFooter as boolean | undefined)
    }
    alignContentToStart={hasQuotedContentReference(entity)}
    gateQuotedTweetExpansion={hasQuotedContentReference(entity)}
    useOverlayCollapseControl={useOverlayCollapseControl}
    selectionMode={selectionMode}
    isMultiSelected={isMultiSelected}
    hasFocusedResult={hasFocusedResult}
    isAnnotationEditing={props.isAnnotationEditing as boolean | undefined}
    frameless={props.frameless as boolean | undefined}
    useExplicitDataOnly={props.useExplicitDataOnly as boolean | undefined}
    annotationPreviewShrinkMetadata={annotationPreviewShrinkMetadata}
    pretextTextBody={pretextTextBody}
    shrinkMeasurementKey={shrinkMeasurementKey}
  >
    {children}
  </ResultCard>
);
