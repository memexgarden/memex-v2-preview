import type { ResultCardNotesAction } from "./result-card-types";
import type { ResultCardLogicState } from "./logic-state";
import type { NativeOpenTarget } from "./utils/mobile-open";
import type { ResultCardActions } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import { LazyResultCardMobileActionSheet } from "./lazy-overlays";
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ExtUIContextType } from "@/features/core/live/ui/types";
import { getEntityShareTitle } from "./logic";
import { ResultCardShellLogic } from "./result-card-shell-logic";

export const ResultCardMobileActionSheetHost = ({
  mobileActionSheetPortalContainer,
  mobileActionSheetStyle,
  logic,
  entity,
  shouldUseUnsavedActionMenu,
  effectiveDisableActions,
  shouldDisablePdfReferenceActions,
  canShowNotesAction,
  canShowYoutubeTranscriptAction,
  canSaveForeignAnnotation,
  isForeignAnnotationSaved,
  isCopying,
  state,
  mobileCopyActionLabel,
  shouldKeepMobileSheetOpenForCopy,
  shareUrl,
  nativeOpenTarget,
  uiContext,
  isMultiSelected,
  notesAction,
  notesActionIcon,
  customMobileActionItems,
  openPrimaryFromMobileSheet,
  openExternallyFromMobileSheet,
  resultActions,
  actionTargetContentId,
  notesReferenceCacheKey,
  openYoutubeTranscript,
  onEdit,
  canonicalResultContentId,
  onDelete,
  handleCopyAction,
  selectionActionContentId,
  index,
  bgModules,
}: {
  mobileActionSheetPortalContainer: ShadowRoot | HTMLElement;
  mobileActionSheetStyle: CSSProperties &
    Record<"--memex-mobile-action-sheet-bottom-safe-area", string>;
  logic: ResultCardShellLogic;
  entity: SearchResultEntity;
  shouldUseUnsavedActionMenu: boolean;
  effectiveDisableActions: boolean | undefined;
  shouldDisablePdfReferenceActions: boolean;
  canShowNotesAction: boolean;
  canShowYoutubeTranscriptAction: boolean;
  canSaveForeignAnnotation: boolean;
  isForeignAnnotationSaved: boolean;
  isCopying: boolean;
  state: ResultCardLogicState;
  mobileCopyActionLabel: string;
  shouldKeepMobileSheetOpenForCopy: boolean;
  shareUrl: string | null;
  nativeOpenTarget: NativeOpenTarget;
  uiContext: "notes" | "search-results" | undefined;
  isMultiSelected: boolean | undefined;
  notesAction: ResultCardNotesAction;
  notesActionIcon: ReactNode;
  customMobileActionItems: ReactNode;
  openPrimaryFromMobileSheet: (event: MouseEvent) => void;
  openExternallyFromMobileSheet: (event: MouseEvent) => void;
  resultActions: ResultCardActions | undefined;
  actionTargetContentId: string;
  notesReferenceCacheKey: string;
  openYoutubeTranscript: (event?: MouseEvent | PointerEvent) => void;
  onEdit: (() => void) | undefined;
  canonicalResultContentId: string;
  onDelete: (() => void) | undefined;
  handleCopyAction: (event?: MouseEvent) => Promise<void>;
  selectionActionContentId: string;
  index: number | undefined;
  bgModules: ExtUIContextType["bgModules"] | undefined;
}) => (
  <LazyResultCardMobileActionSheet
    portalContainer={mobileActionSheetPortalContainer}
    style={mobileActionSheetStyle}
    onClose={logic.closeMobileActionSheet}
    entityType={entity.type}
    shouldUseUnsavedActionMenu={shouldUseUnsavedActionMenu}
    effectiveDisableActions={Boolean(effectiveDisableActions)}
    shouldDisablePdfReferenceActions={shouldDisablePdfReferenceActions}
    canShowNotesAction={canShowNotesAction}
    canShowYoutubeTranscriptAction={canShowYoutubeTranscriptAction}
    canSaveForeignAnnotation={canSaveForeignAnnotation}
    isForeignAnnotationSaved={isForeignAnnotationSaved}
    isCopying={isCopying}
    hasCopyFeedback={state.hasCopyFeedback}
    mobileCopyActionLabel={mobileCopyActionLabel}
    shouldKeepMobileSheetOpenForCopy={shouldKeepMobileSheetOpenForCopy}
    shareUrl={shareUrl}
    nativeOpenTarget={nativeOpenTarget}
    uiContext={uiContext}
    isMultiSelected={isMultiSelected}
    notesAction={notesAction}
    notesActionIcon={notesActionIcon}
    customMobileActionItems={customMobileActionItems}
    onRequestImageFullscreen={(event) => {
      event.stopPropagation();
      logic.requestImageNativeFullscreenFromCard();
    }}
    onOpenPrimary={openPrimaryFromMobileSheet}
    onOpenExternally={openExternallyFromMobileSheet}
    onSaveUnsavedResult={() =>
      logic.saveUnsavedResult({
        entity,
        saveUnsavedResult: resultActions?.saveUnsavedResult,
      })
    }
    onAddToAi={() =>
      logic.addToAiChat({
        entityId: actionTargetContentId,
        addSearchResultToAi: resultActions?.addSearchResultToAi,
      })
    }
    onOpenMobileTagPicker={logic.handleOpenMobileTagPicker}
    onOpenNotes={() =>
      logic.openNotes({
        entityId: notesReferenceCacheKey,
        showNotes: resultActions?.showNotes,
      })
    }
    onOpenYoutubeTranscript={openYoutubeTranscript}
    onEdit={onEdit}
    onSaveForeignAnnotation={() => {
      if (isForeignAnnotationSaved) {
        return;
      }
      void resultActions?.saveAnnotationToLibrary?.(canonicalResultContentId);
    }}
    onDelete={onDelete}
    onCopy={() => {
      void handleCopyAction();
    }}
    onToggleSelection={() =>
      logic.toggleSelection({
        entityId: selectionActionContentId ?? entity.id,
        index,
        toggleSelection: resultActions?.toggleSelection,
      })
    }
    onShare={() =>
      logic.shareResult({
        shareUrl: shareUrl ?? "",
        shareTitle: getEntityShareTitle(entity),
        errorHandling: bgModules?.errorHandling,
      })
    }
    errorHandling={bgModules?.errorHandling}
  />
);
