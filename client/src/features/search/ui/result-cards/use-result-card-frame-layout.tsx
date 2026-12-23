import { useLayoutEffect, type CSSProperties } from "react";
import type { useResultCardShellState } from "./use-result-card-shell-state";
import type { useResultCardShrinkLayout } from "./use-result-card-shrink-layout";
import type { deriveResultCardFooters } from "./result-card-footers";
import type { resolveResultCardContentProps } from "./result-card-content-props";
import type { useResultCardActionContext } from "./result-card-action-context";

export const useResultCardFrameLayout = ({
  state,
  shouldUseFixedCollapsedHeight,
  effectiveFixedCollapsedHeight,
  isCardExpanded,
  isCardSaving,
  isCompact,
  isShrinkMeasurementPending,
  isShrinkable,
  maxExpandedHeight,
  shouldShowPendingTagsSkeleton,
  heightMeasurementKey,
  onResultCardHeightMayChange,
  logic,
  onFrameElementChange,
  effectiveDisableActions,
  shouldDisablePdfReferenceActions,
  hasDashboardActionSheet,
  getLinkUrl,
  selectOnlyInteractions,
  shouldUseDashboardTouchInteractions,
  shouldForceMobileActionSheet,
}: ReturnType<typeof useResultCardShellState> &
  ReturnType<typeof useResultCardShrinkLayout> &
  ReturnType<typeof deriveResultCardFooters> &
  ReturnType<typeof resolveResultCardContentProps> &
  ReturnType<typeof useResultCardActionContext>) => {
  const cardFrameHeightStyle =
    state.animatedCardHeight != null
      ? {
          height: state.animatedCardHeight,
          minHeight: state.animatedCardHeight,
        }
      : shouldUseFixedCollapsedHeight
        ? {
            height: effectiveFixedCollapsedHeight,
            minHeight: effectiveFixedCollapsedHeight,
          }
        : undefined;
  const cardFrameStyle = {
    ...cardFrameHeightStyle,
    "--memex-result-card-action-reserve": "0px",
  } as CSSProperties;
  const heightLayoutSignature = [
    effectiveFixedCollapsedHeight,
    isCardExpanded,
    isCardSaving,
    isCompact,
    isShrinkMeasurementPending,
    isShrinkable,
    maxExpandedHeight,
    shouldShowPendingTagsSkeleton,
    shouldUseFixedCollapsedHeight,
    state.animatedCardHeight,
    state.isCardHeightAnimating,
    state.naturalCardHeight,
    state.shrunkTextHeight,
  ].join("|");
  // Effect: tells the virtualized parent to measure this card's DOM height again after a layout-affecting change.
  useLayoutEffect(() => {
    if (heightMeasurementKey == null) {
      return;
    }
    // The grid's exact height describes only the collapsed preview.
    onResultCardHeightMayChange?.(
      heightMeasurementKey,
      isCardExpanded ? "expanded" : "collapsed",
    );
  }, [
    heightMeasurementKey,
    isCardExpanded,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a changed signature means a changed card height
    heightLayoutSignature,
    onResultCardHeightMayChange,
  ]);
  const handleCardFrameRef = logic.getCardFrameRef(onFrameElementChange);
  const isCardDraggable =
    !effectiveDisableActions &&
    !shouldDisablePdfReferenceActions &&
    !hasDashboardActionSheet &&
    !state.isTagPickerOpen;
  // Touch layouts keep their tap and long-press handling, so only pointer
  // layouts get the link that the browser opens on modified clicks.
  const shouldRenderCardLink =
    getLinkUrl != null && !hasDashboardActionSheet && !selectOnlyInteractions;
  const shouldEnableLongPressActionMenu =
    !effectiveDisableActions &&
    !state.isTagPickerOpen &&
    (shouldUseDashboardTouchInteractions || shouldForceMobileActionSheet);
  return {
    cardFrameStyle,
    handleCardFrameRef,
    isCardDraggable,
    shouldRenderCardLink,
    shouldEnableLongPressActionMenu,
  };
};
