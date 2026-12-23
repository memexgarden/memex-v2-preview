import type { ResultCardShrinkMode } from "./result-card-types";
import type { ResultCardLogicState } from "./logic-state";
import { ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX } from "./constants";
import { SearchResultEntity } from "../search-container/logic";
import { useEffect, useLayoutEffect } from "react";
import { ResultCardShellLogic } from "./result-card-shell-logic";
import { schedulePostPaintShrinkMeasurement } from "./utils/shrink-measurement";

export const useResultCardShrinkMeasurementEffects = ({
  resolvedShrinkMode,
  hasAnnotationPreviewShrinkMetadata,
  shouldWaitForAnnotationInlineReferences,
  logic,
  hasFixedAnnotationInlineReferences,
  shrinkMeasurementKey,
  hasAnnotationReferencePreview,
  hasAnnotationHighlightNotePreview,
  resolvedPrecalculatedShrinkable,
  hasNestedMediaExpansion,
  entity,
  hasMedia,
  fixedCollapsedHeight,
  isCardExpanded,
  isShrinkMeasurementPending,
  isShrinkable,
  state,
}: {
  resolvedShrinkMode: ResultCardShrinkMode;
  hasAnnotationPreviewShrinkMetadata: boolean;
  shouldWaitForAnnotationInlineReferences: boolean;
  logic: ResultCardShellLogic;
  hasFixedAnnotationInlineReferences: boolean;
  shrinkMeasurementKey: string;
  hasAnnotationReferencePreview: boolean;
  hasAnnotationHighlightNotePreview: boolean;
  resolvedPrecalculatedShrinkable: boolean | null;
  hasNestedMediaExpansion: boolean;
  entity: SearchResultEntity;
  hasMedia: boolean;
  fixedCollapsedHeight: number | undefined;
  isCardExpanded: boolean;
  isShrinkMeasurementPending: boolean;
  isShrinkable: boolean;
  state: ResultCardLogicState;
}) => {
  // Effect: measures whether the annotation preview DOM overflows its collapsed height, before paint.
  useLayoutEffect(() => {
    if (resolvedShrinkMode !== "annotation-preview") {
      return;
    }
    if (hasAnnotationPreviewShrinkMetadata) {
      return;
    }
    if (shouldWaitForAnnotationInlineReferences) {
      logic.markShrinkMeasurementPending();
      return;
    }
    if (hasFixedAnnotationInlineReferences) {
      logic.prepareShrinkMeasurement(shrinkMeasurementKey);
      return;
    }
    if (!logic.prepareShrinkMeasurement(shrinkMeasurementKey)) {
      return;
    }
    logic.measureAnnotationPreviewShrinkability({
      hasInlineReferences: hasAnnotationReferencePreview,
      usesSplitPreview: hasAnnotationHighlightNotePreview,
      collapsedHeight: ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
      measurementKey: shrinkMeasurementKey,
    });
  }, [
    logic,
    shrinkMeasurementKey,
    resolvedShrinkMode,
    hasFixedAnnotationInlineReferences,
    hasAnnotationReferencePreview,
    hasAnnotationHighlightNotePreview,
    shouldWaitForAnnotationInlineReferences,
    hasAnnotationPreviewShrinkMetadata,
  ]);
  // Effect: post-paint DOM measurement of whether the card body overflows its collapsed height.
  useEffect(() => {
    if (
      resolvedShrinkMode === "fixed-card" ||
      resolvedShrinkMode === "annotation-preview" ||
      resolvedPrecalculatedShrinkable != null
    ) {
      return;
    }
    if (!logic.prepareShrinkMeasurement(shrinkMeasurementKey)) {
      return;
    }
    return schedulePostPaintShrinkMeasurement(() => {
      if (resolvedShrinkMode === "text-body") {
        logic.measureTextBodyShrinkability({
          hasNestedMediaExpansion,
          measurementKey: shrinkMeasurementKey,
        });
        return;
      }
      logic.measureShrinkability({
        entityType: entity.type,
        hasMedia,
        hasNestedMediaExpansion,
        measurementKey: shrinkMeasurementKey,
      });
    });
  }, [
    logic,
    shrinkMeasurementKey,
    entity.type,
    hasMedia,
    hasNestedMediaExpansion,
    resolvedPrecalculatedShrinkable,
    resolvedShrinkMode,
  ]);
  // Effect: post-paint DOM measurement against the fixed collapsed height.
  useEffect(() => {
    if (
      fixedCollapsedHeight == null ||
      resolvedPrecalculatedShrinkable != null
    ) {
      return;
    }
    return schedulePostPaintShrinkMeasurement(() => {
      logic.measureFixedShrinkability({
        collapsedHeight: fixedCollapsedHeight,
      });
    });
  }, [logic, fixedCollapsedHeight, resolvedPrecalculatedShrinkable]);
  // Effect: post-paint DOM measurement of the annotation card's natural height.
  useEffect(() => {
    if (
      resolvedShrinkMode !== "annotation-preview" ||
      entity.type !== "annotation" ||
      hasAnnotationPreviewShrinkMetadata ||
      isCardExpanded ||
      isShrinkMeasurementPending ||
      isShrinkable
    ) {
      return;
    }
    return schedulePostPaintShrinkMeasurement(() => {
      logic.settleNaturalCardHeight(state.naturalCardHeight);
    });
  }, [
    logic,
    resolvedShrinkMode,
    entity.type,
    hasAnnotationPreviewShrinkMetadata,
    isCardExpanded,
    isShrinkMeasurementPending,
    isShrinkable,
    state.naturalCardHeight,
  ]);
};
