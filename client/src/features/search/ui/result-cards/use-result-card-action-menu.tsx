import { buildResultCardActionMenu } from "./result-card-action-menu-items";
import { useEffect } from "react";
import { useLogic } from "@/features/core/logic/use-logic";
import { ResultCardHotkeyLogic } from "./result-card-hotkey-logic";
import type { useResultCardShellState } from "./use-result-card-shell-state";
import type { useResultCardActionContext } from "./result-card-action-context";
import type { useResultCardEntityContext } from "./use-result-card-entity-context";
import type { resolveResultCardContentProps } from "./result-card-content-props";
import type { useResultCardInteractionHandlers } from "./use-result-card-interaction-handlers";

export const useResultCardActionMenu = ({
  logic,
  shouldUseUnsavedActionMenu,
  canSaveForeignAnnotation,
  isForeignAnnotationSaved,
  canonicalResultContentId,
  notesReferenceCacheKey,
  resultActions,
  entity,
  shouldDisablePdfReferenceActions,
  actionTargetContentId,
  getTransferInput,
  openYoutubeTranscript,
  handleCopyAction,
  onCopyEmbedLink,
  canChangeAnnotationPrivacy,
  onDelete,
  onEdit,
  canEditAnnotation,
  state,
  isAddingToChatGpt,
  getConfiguredActionHotkey,
  isMultiSelected,
  runSelectAction,
  canShowAnnotateAction,
  canShowNotesAction,
  notesAction,
  canShowAssociatedEntitiesAction,
  canShowYoutubeTranscriptAction,
  resultTemplateContentType,
  effectiveDisableActions,
  hasDashboardActionSheet,
  isSelected,
}: ReturnType<typeof useResultCardShellState> &
  ReturnType<typeof useResultCardActionContext> &
  ReturnType<typeof useResultCardEntityContext> &
  ReturnType<typeof resolveResultCardContentProps> &
  ReturnType<typeof useResultCardInteractionHandlers>) => {
  const {
    handleNotesShortcutPointerDown,
    handleNotesShortcutClick,
    resultCardActionMenuItems,
    resultCardListMenuItems,
  } = buildResultCardActionMenu({
    logic,
    shouldUseUnsavedActionMenu,
    canSaveForeignAnnotation,
    isForeignAnnotationSaved,
    canonicalResultContentId,
    notesReferenceCacheKey,
    resultActions,
    entity,
    shouldDisablePdfReferenceActions,
    actionTargetContentId,
    getTransferInput,
    openYoutubeTranscript,
    handleCopyAction,
    onCopyEmbedLink,
    canChangeAnnotationPrivacy,
    onDelete,
    onEdit,
    canEditAnnotation,
    state,
    isAddingToChatGpt,
    getConfiguredActionHotkey,
    isMultiSelected,
    runSelectAction,
    canShowAnnotateAction,
    canShowNotesAction,
    notesAction,
    canShowAssociatedEntitiesAction,
    canShowYoutubeTranscriptAction,
    resultTemplateContentType,
  });
  const shouldHandleResultCardHotkeys =
    !effectiveDisableActions &&
    !hasDashboardActionSheet &&
    (isSelected || state.isActionMenuOpen);
  const { logic: hotkeyLogic } = useLogic({
    LogicClass: ResultCardHotkeyLogic,
    deps: {},
    inputs: {
      items: resultCardActionMenuItems,
      onCloseMenu: logic.closeActionMenu,
    },
  });
  // Effect: document "keydown" listener for the action hotkeys of the selected card.
  useEffect(() => {
    if (!shouldHandleResultCardHotkeys) {
      return;
    }
    const { handleActionHotkey } = hotkeyLogic;
    document.addEventListener("keydown", handleActionHotkey, true);
    return () => {
      document.removeEventListener("keydown", handleActionHotkey, true);
    };
  }, [hotkeyLogic, shouldHandleResultCardHotkeys]);
  return {
    handleNotesShortcutPointerDown,
    handleNotesShortcutClick,
    resultCardListMenuItems,
  };
};
