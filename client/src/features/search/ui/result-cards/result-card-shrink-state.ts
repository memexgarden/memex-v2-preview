import type { SearchResultEntity } from "../search-container/logic";
import {
  getElementContentHeight,
  getNaturalCardHeight,
  getNestedFixedCollapsedOverflowHeight,
  getRenderedElementHeight,
  resultCardShrinkMeasurementCache,
  setResultCardShrinkMeasurementCacheEntry,
  shouldReduceMotion,
  withUnclampedResultCardMeasurement,
} from "./card-measurement";
import type { ShrinkMeasurementResult } from "./card-measurement";
import {
  ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
  ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
  RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
} from "./constants";
import type { ResultCardShrinkMeasurementParams } from "./logic-state";
import { getResultCardTextClampHeight } from "./shrink-utils";
import { schedulePostPaintShrinkMeasurement } from "./utils/shrink-measurement";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardElements } from "./result-card-elements";

const SHRINK_OVERFLOW_TOLERANCE_PX = 2;
const HEIGHT_SETTLE_ANIMATION_MIN_DELTA_PX = 2;

export interface ResultCardShrinkStateContext extends Pick<
  ResultCardCore,
  "commitState" | "getInputs" | "getState"
> {
  readonly elements: Pick<
    ResultCardElements,
    "cardRef" | "contentRef" | "textBodyRef" | "textContentRef"
  >;
}

/** Measures whether a result card overflows its collapsed height and settles its height. */
export function createResultCardShrinkState(ctx: ResultCardShrinkStateContext) {
  let activeShrinkMeasurementKey: string | null = ctx.getState()
    .isShrinkMeasurementPending
    ? null
    : (ctx.getInputs().initialShrinkMeasurement?.measurementKey ?? null);
  let cancelCardHeightAnimationFrame: (() => void) | null = null;

  const clearCardHeightAnimationFrame = () => {
    cancelCardHeightAnimationFrame?.();
    cancelCardHeightAnimationFrame = null;
  };

  const prepareShrinkMeasurement = (measurementKey: string): boolean => {
    if (
      activeShrinkMeasurementKey === measurementKey &&
      !ctx.getState().isShrinkMeasurementPending
    ) {
      return false;
    }

    if (applyCachedShrinkMeasurement(measurementKey)) {
      return false;
    }

    markShrinkMeasurementPending();
    return true;
  };

  const applyCachedShrinkMeasurement = (measurementKey?: string): boolean => {
    const cachedMeasurement =
      measurementKey == null
        ? undefined
        : resultCardShrinkMeasurementCache.get(measurementKey);
    if (measurementKey == null || cachedMeasurement == null) {
      return false;
    }
    activeShrinkMeasurementKey = measurementKey;
    ctx.commitState({
      isShrinkMeasurementPending: false,
      isShrinkable: cachedMeasurement.isShrinkable,
      shrunkTextHeight: cachedMeasurement.shrunkTextHeight,
      naturalCardHeight: cachedMeasurement.naturalCardHeight ?? null,
      animatedCardHeight: null,
      isCardHeightAnimating: false,
    });
    return true;
  };

  const measureShrinkability = (params: {
    entityType: SearchResultEntity["type"];
    hasMedia: boolean;
    hasNestedMediaExpansion?: boolean;
    measurementKey?: string;
  }) => {
    if (applyCachedShrinkMeasurement(params.measurementKey)) {
      return;
    }

    withUnclampedResultCardMeasurement(ctx.elements.cardRef.current, () => {
      const textElement = ctx.elements.textContentRef.current;
      if (!textElement) {
        commitShrinkMeasurement(params.measurementKey, {
          isShrinkable: false,
          shrunkTextHeight: null,
          naturalCardHeight: getNaturalCardHeight(ctx.elements.cardRef.current),
        });
        return;
      }

      const shrunkTextHeight = getResultCardTextClampHeight({
        textElement,
        hasMedia: params.hasMedia,
      });
      const contentElement = ctx.elements.contentRef.current;
      const contentHeight =
        contentElement != null ? getElementContentHeight(contentElement) : 0;
      const textHeight = getElementContentHeight(textElement);
      const nestedFixedCollapsedOverflowHeight =
        contentElement != null
          ? getNestedFixedCollapsedOverflowHeight(contentElement)
          : 0;
      const defaultCollapsedContentHeight =
        contentHeight - textHeight + RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX;
      const renderedContentHeight =
        contentHeight + nestedFixedCollapsedOverflowHeight;
      const renderedContentShrinkable =
        renderedContentHeight - defaultCollapsedContentHeight >
        SHRINK_OVERFLOW_TOLERANCE_PX;
      const isShrinkable =
        shrunkTextHeight != null ||
        renderedContentShrinkable ||
        params.hasNestedMediaExpansion === true;

      commitShrinkMeasurement(params.measurementKey, {
        isShrinkable,
        shrunkTextHeight: isShrinkable
          ? RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX
          : null,
        naturalCardHeight: isShrinkable
          ? null
          : getNaturalCardHeight(ctx.elements.cardRef.current),
      });
    });
  };

  const measureFixedShrinkability = (params: { collapsedHeight: number }) => {
    const cardElement = ctx.elements.cardRef.current;
    const naturalCardHeight = getNaturalCardHeight(cardElement);
    const isShrinkable =
      naturalCardHeight != null &&
      naturalCardHeight - params.collapsedHeight > SHRINK_OVERFLOW_TOLERANCE_PX;

    if (
      ctx.getState().isShrinkMeasurementPending &&
      cardElement != null &&
      ctx.getInputs().entity.type !== "annotation" &&
      !shouldReduceMotion()
    ) {
      const currentHeight = getRenderedElementHeight(cardElement);
      if (currentHeight > 0) {
        const targetHeight = isShrinkable
          ? params.collapsedHeight
          : (naturalCardHeight ?? getElementContentHeight(cardElement));

        if (
          targetHeight > 0 &&
          Math.abs(targetHeight - currentHeight) >
            HEIGHT_SETTLE_ANIMATION_MIN_DELTA_PX
        ) {
          clearCardHeightAnimationFrame();
          ctx.commitState({
            animatedCardHeight: currentHeight,
            isCardHeightAnimating: true,
          });
          cancelCardHeightAnimationFrame = schedulePostPaintShrinkMeasurement(
            () => {
              cancelCardHeightAnimationFrame = null;
              commitShrinkMeasurement(undefined, {
                isShrinkable,
                shrunkTextHeight: null,
                naturalCardHeight,
              });
              ctx.commitState({
                animatedCardHeight: targetHeight,
                isCardHeightAnimating: true,
              });
            },
          );
          return;
        }
      }
    }

    commitShrinkMeasurement(undefined, {
      isShrinkable,
      shrunkTextHeight: null,
      naturalCardHeight,
    });
  };

  const measureTextBodyShrinkability = (params: {
    hasNestedMediaExpansion?: boolean;
    measurementKey?: string;
  }) => {
    if (applyCachedShrinkMeasurement(params.measurementKey)) {
      return;
    }

    if (params.hasNestedMediaExpansion === true) {
      commitShrinkMeasurement(params.measurementKey, {
        isShrinkable: true,
        shrunkTextHeight: null,
        naturalCardHeight: null,
      });
      return;
    }

    withUnclampedResultCardMeasurement(ctx.elements.cardRef.current, () => {
      const textBodyElement = ctx.elements.textBodyRef.current;
      const isTextBodyOverflowing =
        textBodyElement != null &&
        textBodyElement.scrollHeight - textBodyElement.clientHeight >
          SHRINK_OVERFLOW_TOLERANCE_PX;

      commitShrinkMeasurement(params.measurementKey, {
        isShrinkable: isTextBodyOverflowing,
        shrunkTextHeight: null,
        naturalCardHeight: isTextBodyOverflowing
          ? null
          : getNaturalCardHeight(ctx.elements.cardRef.current),
      });
    });
  };

  const measureAnnotationPreviewShrinkability = (params: {
    hasInlineReferences: boolean;
    usesSplitPreview?: boolean;
    collapsedHeight?: number;
    measurementKey?: string;
  }) => {
    if (applyCachedShrinkMeasurement(params.measurementKey)) {
      return;
    }

    if (params.usesSplitPreview === true) {
      const textBodyElement = ctx.elements.textBodyRef.current;
      const previewPartElements =
        textBodyElement == null
          ? []
          : Array.from(
              textBodyElement.querySelectorAll<HTMLElement>(
                '[data-annotation-split-preview-part="true"]',
              ),
            );
      const isShrinkable = previewPartElements.some(
        (element) =>
          element.scrollHeight - element.clientHeight >
          SHRINK_OVERFLOW_TOLERANCE_PX,
      );

      commitShrinkMeasurement(params.measurementKey, {
        isShrinkable,
        shrunkTextHeight: null,
        naturalCardHeight: isShrinkable
          ? null
          : getNaturalCardHeight(ctx.elements.cardRef.current),
      });
      return;
    }

    if (!params.hasInlineReferences) {
      measureTextBodyShrinkability({
        measurementKey: params.measurementKey,
      });
      return;
    }

    const collapsedHeight =
      params.collapsedHeight ?? ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX;
    const cardElement = ctx.elements.cardRef.current;
    withUnclampedResultCardMeasurement(cardElement, () => {
      const naturalCardHeight = getNaturalCardHeight(cardElement);
      const measuredHeight =
        naturalCardHeight ??
        (cardElement == null ? 0 : cardElement.scrollHeight);
      const isShrinkable =
        measuredHeight - collapsedHeight > SHRINK_OVERFLOW_TOLERANCE_PX;

      commitShrinkMeasurement(params.measurementKey, {
        isShrinkable,
        shrunkTextHeight: null,
        naturalCardHeight: isShrinkable ? null : naturalCardHeight,
      });
    });
  };

  const applySynchronousShrinkMeasurement = (params: {
    isShrinkable: boolean;
    measurementKey?: string;
  }) => {
    commitShrinkMeasurement(params.measurementKey, {
      isShrinkable: params.isShrinkable,
      shrunkTextHeight: null,
      naturalCardHeight: null,
    });
  };

  const commitShrinkMeasurement = (
    measurementKey: string | undefined,
    result: ShrinkMeasurementResult,
  ) => {
    if (measurementKey != null) {
      setResultCardShrinkMeasurementCacheEntry(measurementKey, result);
      activeShrinkMeasurementKey = measurementKey;
    }

    const nextNaturalCardHeight = result.naturalCardHeight ?? null;
    if (
      !ctx.getState().isShrinkMeasurementPending &&
      ctx.getState().isShrinkable === result.isShrinkable &&
      ctx.getState().shrunkTextHeight === result.shrunkTextHeight &&
      ctx.getState().naturalCardHeight === nextNaturalCardHeight &&
      ctx.getState().animatedCardHeight == null &&
      !ctx.getState().isCardHeightAnimating
    ) {
      return;
    }

    ctx.commitState({
      isShrinkMeasurementPending: false,
      isShrinkable: result.isShrinkable,
      shrunkTextHeight: result.shrunkTextHeight,
      naturalCardHeight: nextNaturalCardHeight,
      animatedCardHeight: null,
      isCardHeightAnimating: false,
    });
  };

  const handleCardHeightTransitionEnd = (propertyName: string) => {
    if (propertyName !== "height" || !ctx.getState().isCardHeightAnimating) {
      return;
    }

    clearCardHeightAnimationFrame();
    ctx.commitState({
      animatedCardHeight: null,
      isCardHeightAnimating: false,
    });
  };

  const markShrinkMeasurementPending = () => {
    if (ctx.getState().isShrinkMeasurementPending) {
      return;
    }

    ctx.commitState({
      isShrinkMeasurementPending: true,
      shrunkTextHeight: null,
      naturalCardHeight: null,
      isShrinkable: false,
      animatedCardHeight: null,
      isCardHeightAnimating: false,
    });
  };

  const settleNaturalCardHeight = (
    knownNaturalCardHeight: number | null = ctx.getState().naturalCardHeight,
  ) => {
    if (
      ctx.getState().isShrinkMeasurementPending ||
      ctx.getState().isShrinkable ||
      ctx.getState().isCardExpanded
    ) {
      return;
    }

    const naturalCardHeight = getNaturalCardHeight(
      ctx.elements.cardRef.current,
    );
    if (naturalCardHeight == null) {
      return;
    }

    if (
      knownNaturalCardHeight != null &&
      Math.abs(knownNaturalCardHeight - naturalCardHeight) <=
        HEIGHT_SETTLE_ANIMATION_MIN_DELTA_PX
    ) {
      return;
    }

    ctx.commitState({ naturalCardHeight });
  };

  const measureCurrentShrinkability = (
    params: ResultCardShrinkMeasurementParams,
  ): void => {
    if (params.resolvedShrinkMode === "fixed-card") {
      measureFixedShrinkability({
        collapsedHeight:
          params.fixedCollapsedHeight ??
          ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
      });
      return;
    }
    if (params.resolvedShrinkMode === "text-body") {
      measureTextBodyShrinkability({
        hasNestedMediaExpansion: params.hasNestedMediaExpansion,
        measurementKey: params.shrinkMeasurementKey,
      });
      return;
    }
    if (params.resolvedShrinkMode === "annotation-preview") {
      if (params.hasAnnotationPreviewShrinkMetadata) {
        return;
      }
      measureAnnotationPreviewShrinkability({
        hasInlineReferences: params.hasAnnotationReferencePreview,
        usesSplitPreview: params.hasAnnotationHighlightNotePreview,
        collapsedHeight: ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
        measurementKey: params.shrinkMeasurementKey,
      });
      return;
    }
    measureShrinkability({
      entityType: ctx.getInputs().entity.type,
      hasMedia: params.hasMedia,
      hasNestedMediaExpansion: params.hasNestedMediaExpansion,
      measurementKey: params.shrinkMeasurementKey,
    });
  };

  const handleShrinkMeasurementPending = (
    params: ResultCardShrinkMeasurementParams,
  ): void => {
    if (params.hasAnnotationPreviewShrinkMetadata) {
      return;
    }
    if (params.fixedCollapsedHeight != null) {
      measureFixedShrinkability({
        collapsedHeight: params.fixedCollapsedHeight,
      });
      return;
    }
    if (params.resolvedShrinkMode === "annotation-preview") {
      prepareShrinkMeasurement(params.shrinkMeasurementKey);
      return;
    }
    markShrinkMeasurementPending();
  };

  return {
    prepareShrinkMeasurement,
    measureShrinkability,
    measureFixedShrinkability,
    measureTextBodyShrinkability,
    measureAnnotationPreviewShrinkability,
    applySynchronousShrinkMeasurement,
    handleCardHeightTransitionEnd,
    markShrinkMeasurementPending,
    settleNaturalCardHeight,
    measureCurrentShrinkability,
    handleShrinkMeasurementPending,
    clearCardHeightAnimationFrame,
  };
}

export type ResultCardShrinkState = ReturnType<
  typeof createResultCardShrinkState
>;
