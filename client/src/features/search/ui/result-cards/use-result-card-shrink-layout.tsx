import { getAnnotationHighlightNotePreviewContent } from "./utils/annotation-highlight-note-preview";
import {
  ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
  ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
} from "./constants";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { useLayoutEffect } from "react";
import { resolveEntityFromCache } from "./logic";
import type { resolveResultCardContentProps } from "./result-card-content-props";
import type { useResultCardEntityContext } from "./use-result-card-entity-context";
import type { useResultCardShellState } from "./use-result-card-shell-state";

export const useResultCardShrinkLayout = ({
  entity,
  referencesByContentEntityId,
  annotationSizingEntity,
  contentEntitiesById,
  annotationPreviewShrinkMetadata,
  forceExpanded,
  state,
  resolvedPrecalculatedShrinkable,
  forceShrinkable,
  resolvedShrinkMode,
  disableExpandControls,
  fixedCollapsedHeight,
  reserveFixedCollapsedHeight,
  hasMedia,
  useOverlayCollapseControl,
  forceOverlayMetadataFooter,
  gateQuotedTweetExpansion,
  shrinkMeasurementKey,
  logic,
}: ReturnType<typeof resolveResultCardContentProps> &
  ReturnType<typeof useResultCardEntityContext> &
  ReturnType<typeof useResultCardShellState>) => {
  const annotationInlineReferenceIds =
    entity.type === "annotation"
      ? getContentEntityReferenceIds(
          referencesByContentEntityId[entity.id]?.contentEntityIds,
        )
      : [];
  const hasAnnotationInlineReferences = annotationInlineReferenceIds.length > 0;
  const hasAnnotationHighlightNotePreview =
    entity.type === "annotation" &&
    getAnnotationHighlightNotePreviewContent({
      annotationContent: annotationSizingEntity.content,
      contentEntitiesById,
      relatedContentIds: annotationInlineReferenceIds,
    }) != null;
  const hasFixedAnnotationInlineReferences =
    hasAnnotationInlineReferences && !hasAnnotationHighlightNotePreview;
  const hasUnresolvedAnnotationInlineReferences =
    entity.type === "annotation" &&
    annotationInlineReferenceIds.some(
      (referenceId) =>
        resolveEntityFromCache(contentEntitiesById, referenceId) == null,
    );
  const shouldWaitForAnnotationInlineReferences =
    entity.type === "annotation" &&
    hasAnnotationInlineReferences &&
    hasUnresolvedAnnotationInlineReferences;
  const resolvedAnnotationPreviewShrinkMetadata =
    entity.type === "annotation" ? annotationPreviewShrinkMetadata : undefined;
  const hasAnnotationPreviewShrinkMetadata =
    resolvedAnnotationPreviewShrinkMetadata != null;
  const isAnnotationPreviewShrinkable =
    resolvedAnnotationPreviewShrinkMetadata?.isShrinkable === true;
  const hasAnnotationReferencePreview =
    hasFixedAnnotationInlineReferences ||
    shouldWaitForAnnotationInlineReferences;
  const isCardExpanded = forceExpanded || state.isCardExpanded;
  const isShrinkMeasurementPending =
    hasAnnotationPreviewShrinkMetadata ||
    resolvedPrecalculatedShrinkable != null
      ? false
      : state.isShrinkMeasurementPending;
  const isShrinkable =
    isAnnotationPreviewShrinkable ||
    (resolvedPrecalculatedShrinkable ?? state.isShrinkable) ||
    forceShrinkable;
  const isCompact = !isCardExpanded && isShrinkable;
  const isPreviewCollapsed =
    !isCardExpanded && (isShrinkMeasurementPending || isShrinkable);
  const shouldUsePendingPdfCollapsedLayout =
    entity.type === "pdf" &&
    resolvedShrinkMode === "text-body" &&
    !isCardExpanded &&
    isShrinkMeasurementPending;
  const isTextBodyClamped =
    (resolvedShrinkMode === "text-body" ||
      (resolvedShrinkMode === "annotation-preview" &&
        !hasAnnotationReferencePreview)) &&
    !isCardExpanded &&
    (isShrinkMeasurementPending || isShrinkable);
  const isExpansionInteractive = isCompact && !disableExpandControls;
  const pendingMeasurementCollapsedHeight =
    resolvedShrinkMode === "fixed-card" &&
    !isCardExpanded &&
    isShrinkMeasurementPending
      ? (fixedCollapsedHeight ??
        ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX)
      : undefined;
  const annotationCollapsedHeight =
    resolvedShrinkMode === "fixed-card" &&
    entity.type === "annotation" &&
    !isCardExpanded &&
    isShrinkable
      ? ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX
      : undefined;
  const annotationPreviewCollapsedHeight =
    resolvedShrinkMode === "annotation-preview" &&
    entity.type === "annotation" &&
    !hasAnnotationPreviewShrinkMetadata &&
    !isCardExpanded &&
    (isShrinkMeasurementPending || isShrinkable)
      ? ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX
      : undefined;
  const effectiveFixedCollapsedHeight =
    fixedCollapsedHeight ??
    pendingMeasurementCollapsedHeight ??
    annotationPreviewCollapsedHeight ??
    annotationCollapsedHeight;
  const shouldUseFixedCollapsedHeight =
    !isCardExpanded &&
    effectiveFixedCollapsedHeight != null &&
    (isShrinkMeasurementPending || isShrinkable || reserveFixedCollapsedHeight);
  const shouldAnchorMediaToBottom =
    shouldUseFixedCollapsedHeight && hasMedia && useOverlayCollapseControl;
  const shouldOverlayTagsOnMedia =
    (hasMedia || forceOverlayMetadataFooter) && !isCardExpanded;
  const hasNestedMediaExpansion = gateQuotedTweetExpansion;
  const shrinkMeasurementParams = {
    resolvedShrinkMode,
    fixedCollapsedHeight,
    hasNestedMediaExpansion,
    shrinkMeasurementKey,
    hasAnnotationPreviewShrinkMetadata,
    hasAnnotationReferencePreview,
    hasAnnotationHighlightNotePreview,
    hasMedia,
  };
  const measureCurrentShrinkability = () =>
    logic.measureCurrentShrinkability(shrinkMeasurementParams);
  const handleShrinkMeasurementPending = () =>
    logic.handleShrinkMeasurementPending(shrinkMeasurementParams);
  // Effect: shared shrink-measurement cache, filled before paint. RX-08
  useLayoutEffect(() => {
    if (!isAnnotationPreviewShrinkable) {
      return;
    }
    logic.applySynchronousShrinkMeasurement({
      isShrinkable: true,
      measurementKey: shrinkMeasurementKey,
    });
  }, [logic, isAnnotationPreviewShrinkable, shrinkMeasurementKey]);
  return {
    hasAnnotationHighlightNotePreview,
    hasFixedAnnotationInlineReferences,
    shouldWaitForAnnotationInlineReferences,
    hasAnnotationPreviewShrinkMetadata,
    hasAnnotationReferencePreview,
    isCardExpanded,
    isShrinkMeasurementPending,
    isShrinkable,
    isCompact,
    isPreviewCollapsed,
    shouldUsePendingPdfCollapsedLayout,
    isTextBodyClamped,
    isExpansionInteractive,
    effectiveFixedCollapsedHeight,
    shouldUseFixedCollapsedHeight,
    shouldAnchorMediaToBottom,
    shouldOverlayTagsOnMedia,
    hasNestedMediaExpansion,
    measureCurrentShrinkability,
    handleShrinkMeasurementPending,
  };
};
