import { useResultCardShrinkMeasurementEffects } from "./use-result-card-shrink-measurement-effects";
import { getConfiguredResultCardActionHotkey } from "./result-card-configured-shortcuts";
import { SearchResultEntity } from "../search-container/logic";
import {
  type ShortcutActionId,
  SETTINGS_CONFIG,
} from "@app/common/features/users/types";
import { useEffect, useLayoutEffect, type MouseEvent } from "react";
import {
  formatSearchResultDate,
  resolveSearchResultDateValue,
} from "./utils/format-search-result-date";
import type { useResultCardActionContext } from "./result-card-action-context";
import type { useResultCardShellState } from "./use-result-card-shell-state";
import type { useResultCardShrinkLayout } from "./use-result-card-shrink-layout";
import type { resolveResultCardContentProps } from "./result-card-content-props";

export const useResultCardInteractionHandlers = ({
  shouldInstallUnderlyingClickSuppressor,
  logic,
  resolvedShrinkMode,
  hasAnnotationPreviewShrinkMetadata,
  shouldWaitForAnnotationInlineReferences,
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
  searchResultDateFormat,
  isAnnotationEditing,
  observedState,
}: ReturnType<typeof useResultCardActionContext> &
  ReturnType<typeof useResultCardShellState> &
  ReturnType<typeof useResultCardShrinkLayout> &
  ReturnType<typeof resolveResultCardContentProps>) => {
  // Effect: document listeners that swallow the click of the press that closes the mobile action sheet.
  useEffect(() => {
    if (!shouldInstallUnderlyingClickSuppressor) {
      return;
    }
    document.addEventListener(
      "pointerdown",
      logic.disarmUnderlyingClickSuppression,
      true,
    );
    document.addEventListener("click", logic.suppressUnderlyingClick, true);
    return () => {
      document.removeEventListener(
        "pointerdown",
        logic.disarmUnderlyingClickSuppression,
        true,
      );
      document.removeEventListener(
        "click",
        logic.suppressUnderlyingClick,
        true,
      );
    };
  }, [logic, shouldInstallUnderlyingClickSuppressor]);
  useResultCardShrinkMeasurementEffects({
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
  });
  // Effect: resolves which DOM element anchors the tag picker after the tag pills render.
  useLayoutEffect(() => {
    logic.updateResolvedTagPickerTarget(
      state.isTagPickerOpen,
      state.tagPickerAnchor,
    );
  }, [logic, state.isTagPickerOpen, state.tagPickerAnchor]);
  const {
    publishedAt,
    shouldUsePublishedDate,
    dateValue: searchResultDateValue,
  } = resolveSearchResultDateValue(
    entity as SearchResultEntity & { published_at?: unknown },
  );
  const formattedSearchResultDate = formatSearchResultDate(
    searchResultDateValue,
    searchResultDateFormat,
  );
  const isEditingAnnotation =
    isAnnotationEditing === true && entity.type === "annotation";
  // An annotation being edited shows only its editor, which fills the card.
  const shouldRenderDatePill = entity.unsaved !== true && !isEditingAnnotation;
  const shortcutActions =
    observedState.shortcutActions ?? SETTINGS_CONFIG.shortcuts.actions;
  const getConfiguredActionHotkey = (actionId: ShortcutActionId) =>
    getConfiguredResultCardActionHotkey(shortcutActions, actionId);
  const runSelectAction = (event?: MouseEvent) => logic.runSelectAction(event);
  const handleSelectShortcutPointerDown = logic.handleSelectShortcutPointerDown;
  const handleSelectShortcutClick = logic.handleSelectShortcutClick;
  const handleResultCardPointerEnter = () => {
    logic.setResultCardHovered(true);
  };
  const handleResultCardPointerLeave = () => {
    logic.setResultCardHovered(false);
    logic.setDidRunKeyboardHoverSelectAction(false);
  };
  const handleResultCardMouseEnter = logic.handleResultCardMouseEnter;
  // Effect: document key and window blur listeners for the hold-B hover-select shortcut.
  useEffect(() => {
    document.addEventListener("keydown", logic.handleHoverSelectKeyDown);
    document.addEventListener("keyup", logic.handleHoverSelectKeyUp);
    window.addEventListener("blur", logic.resetKeyboardHoverSelectShortcut);
    return () => {
      document.removeEventListener("keydown", logic.handleHoverSelectKeyDown);
      document.removeEventListener("keyup", logic.handleHoverSelectKeyUp);
      window.removeEventListener(
        "blur",
        logic.resetKeyboardHoverSelectShortcut,
      );
    };
  }, [logic]);
  return {
    publishedAt,
    shouldUsePublishedDate,
    formattedSearchResultDate,
    isEditingAnnotation,
    shouldRenderDatePill,
    getConfiguredActionHotkey,
    runSelectAction,
    handleSelectShortcutPointerDown,
    handleSelectShortcutClick,
    handleResultCardPointerEnter,
    handleResultCardPointerLeave,
    handleResultCardMouseEnter,
  };
};
